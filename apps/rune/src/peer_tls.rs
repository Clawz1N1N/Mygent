//! Direct native links. A new certificate for every offer, no global trust store.
use super::{Command, Event, MAX};
#[path = "peer_reconnect.rs"]
mod reconnect;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use rustls::{
    ClientConfig, ClientConnection, Connection, RootCertStore, ServerConfig, ServerConnection,
    crypto::aws_lc_rs,
    pki_types::{CertificateDer, PrivatePkcs8KeyDer},
    version::TLS13,
};
use std::{
    io::{self, Read, Write},
    net::{IpAddr, SocketAddr, TcpListener, TcpStream},
    sync::{
        Arc,
        mpsc::{Receiver, TryRecvError},
    },
    thread,
    time::{Duration, Instant},
};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
const NAME: &str = "peer.mygent.invalid";
const LIFE: Duration = Duration::from_secs(300);
const PREFIX: &str = "mygent-tls1.";
// Older Rune peers do not negotiate ALPN. They continue to receive only chat archives.
const WITH_MODELS: &[u8] = b"mygent-sync-retry-v5";
const WITH_PORTABLE: &[u8] = b"mygent-sync-retry-v4";
const WITH_TASKS: &[u8] = b"mygent-sync-retry-v3";
const WITH_ACTIVITY: &[u8] = b"mygent-sync-retry-v2";
const WITH_SYNC: &[u8] = b"mygent-sync-v1";
const WITH_NAMES: &[u8] = b"mygent-names-v1";
fn provider() -> Arc<rustls::crypto::CryptoProvider> {
    let mut provider = aws_lc_rs::default_provider();
    provider.kx_groups = vec![aws_lc_rs::kx_group::X25519MLKEM768];
    Arc::new(provider)
}
fn allowed(addr: SocketAddr) -> bool {
    let ip = addr.ip();
    addr.port() != 0
        && !ip.is_unspecified()
        && !ip.is_multicast()
        && !matches!(ip,IpAddr::V4(v) if v.is_broadcast())
}
fn invite(addr: SocketAddr, cert: &[u8]) -> String {
    format!(
        "{PREFIX}{}.{}",
        B64.encode(addr.to_string()),
        B64.encode(cert)
    )
}
pub fn address(code: &str) -> Option<SocketAddr> {
    let (addr, cert) = code.trim().strip_prefix(PREFIX)?.split_once('.')?;
    if addr.len() > 96 || cert.len() > 4096 || cert.is_empty() {
        return None;
    }
    let addr = String::from_utf8(B64.decode(addr).ok()?)
        .ok()?
        .parse()
        .ok()?;
    allowed(addr).then_some(addr)
}
fn accept(
    bind: &str,
    report: &impl Fn(Event),
    commands: &Receiver<Command>,
) -> Result<(TcpStream, Connection)> {
    let listener = TcpListener::bind(bind.parse::<SocketAddr>()?)?;
    let addr = listener.local_addr()?;
    if !allowed(addr) {
        return Err("choose an interface".into());
    }
    let key = rcgen::generate_simple_self_signed(vec![NAME.to_owned()])?;
    let cert = key.cert.der().clone();
    let identity = PrivatePkcs8KeyDer::from(key.signing_key.serialize_der());
    let mut cfg = ServerConfig::builder_with_provider(provider())
        .with_protocol_versions(&[&TLS13])?
        .with_no_client_auth()
        .with_single_cert(vec![cert.clone()], identity.into())?;
    cfg.alpn_protocols = vec![
        WITH_MODELS.to_vec(),
        WITH_PORTABLE.to_vec(),
        WITH_TASKS.to_vec(),
        WITH_ACTIVITY.to_vec(),
        reconnect::OFFER.to_vec(),
        WITH_SYNC.to_vec(),
        WITH_NAMES.to_vec(),
    ];
    listener.set_nonblocking(true)?;
    report(Event::Offer(invite(addr, cert.as_ref())));
    let start = Instant::now();
    loop {
        if start.elapsed() >= LIFE || !matches!(commands.try_recv(), Err(TryRecvError::Empty)) {
            return Err("expired".into());
        }
        match listener.accept() {
            Ok((stream, _)) => return Ok((stream, ServerConnection::new(cfg.into())?.into())),
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(90))
            }
            Err(e) => return Err(e.into()),
        }
    }
}
fn connect(code: &str) -> Result<(TcpStream, Connection)> {
    let addr = address(code).ok_or("invalid invite")?;
    let (_, der) = code.trim().rsplit_once('.').ok_or("missing certificate")?;
    let mut roots = RootCertStore::empty();
    roots.add(CertificateDer::from(B64.decode(der)?))?;
    let mut cfg = ClientConfig::builder_with_provider(provider())
        .with_protocol_versions(&[&TLS13])?
        .with_root_certificates(roots)
        .with_no_client_auth();
    cfg.alpn_protocols = vec![
        WITH_MODELS.to_vec(),
        WITH_PORTABLE.to_vec(),
        WITH_TASKS.to_vec(),
        WITH_ACTIVITY.to_vec(),
        reconnect::OFFER.to_vec(),
        WITH_SYNC.to_vec(),
        WITH_NAMES.to_vec(),
    ];
    let client = ClientConnection::new(cfg.into(), NAME.try_into()?)?;
    Ok((
        TcpStream::connect_timeout(&addr, Duration::from_secs(7))?,
        client.into(),
    ))
}
pub enum Start {
    Listen(String),
    Join(String),
}
pub fn run(start: Start, mut commands: Receiver<Command>, report: impl Fn(Event)) -> Result<()> {
    let (mut socket, mut tls) = match start {
        Start::Listen(addr) => accept(&addr, &report, &commands)?,
        Start::Join(code) => connect(&code)?,
    };
    handshake(&mut socket, &mut tls)?;
    let subscriptions = tls.alpn_protocol() == Some(WITH_MODELS);
    let portable = subscriptions || tls.alpn_protocol() == Some(WITH_PORTABLE);
    let tasks = portable || tls.alpn_protocol() == Some(WITH_TASKS);
    let activity = tasks || tls.alpn_protocol() == Some(WITH_ACTIVITY);
    let peer = if activity || tls.alpn_protocol() == Some(reconnect::OFFER) {
        Some(reconnect::Peer::exchange(&mut socket, &mut tls)?)
    } else {
        None
    };
    let sync = peer.is_some() || tls.alpn_protocol() == Some(WITH_SYNC);

    let bytes = tls.export_keying_material([0u8; 12], b"EXPORTER-Mygent-Pair-v1", None)?;
    let code = bytes
        .chunks_exact(2)
        .map(|p| format!("{:02x}{:02x}", p[0], p[1]))
        .collect::<Vec<_>>()
        .join(" ");
    report(Event::Compare(code));
    if sync {
        report(Event::SupportsSync {
            subscriptions,
            activity,
            tasks,
            portable,
        })
    }
    let mut paired = false;
    loop {
        let result = pump(socket, tls, &commands, &report, &mut paired, peer.is_some());
        if !paired || result.is_ok() {
            return result;
        }
        let Some(peer) = &peer else { return result };
        report(Event::Interrupted);
        (socket, tls) = peer.retry(&commands)?;
        let (tx, rx) = std::sync::mpsc::sync_channel(8);
        commands = rx;
        report(Event::Restored(tx));
    }
}
fn handshake(socket: &mut TcpStream, tls: &mut Connection) -> Result<()> {
    // Windows may propagate nonblocking mode from the listening socket.
    socket.set_nonblocking(false)?;
    socket.set_nodelay(true)?;
    socket.set_write_timeout(Some(Duration::from_secs(10)))?;
    socket.set_read_timeout(Some(Duration::from_secs(8)))?;
    while tls.is_handshaking() {
        tls.complete_io(socket)?;
    }
    Ok(())
}

fn pump(
    mut socket: TcpStream,
    mut tls: Connection,
    commands: &Receiver<Command>,
    report: &impl Fn(Event),
    paired: &mut bool,
    rejoin: bool,
) -> Result<()> {
    let sync = rejoin || tls.alpn_protocol() == Some(WITH_SYNC);
    let names = sync || tls.alpn_protocol() == Some(WITH_NAMES);
    socket.set_read_timeout(Some(Duration::from_millis(200)))?;
    let began = Instant::now();
    let mut local = *paired;
    let mut remote = *paired;
    let mut heard = Instant::now();
    let mut heartbeat = Instant::now();
    let mut pending = Vec::new();
    let mut buffer = [0; 16384];
    // Both devices may start large transfers together. Drain both directions
    // during writes so neither TCP send buffer blocks the peer's reader.
    let mut outbound: Option<(Vec<u8>, usize, bool)> = None;
    let mut progress = Instant::now();
    loop {
        if !(local && remote) && began.elapsed() >= LIFE {
            return Err("confirmation expired".into());
        }
        if rejoin && *paired && heard.elapsed() > Duration::from_secs(120) {
            return Err("peer idle timeout".into());
        }
        if outbound.is_none() {
            let mut ack_pending = false;
            let (mut payload, manual) = match commands.try_recv() {
                Ok(Command::Confirm) if !local => {
                    local = true;
                    ack_pending = true;
                    if remote {
                        *paired = true;
                        report(Event::Ready { names })
                    }
                    (Vec::new(), false)
                }
                Ok(Command::Name(name)) if local && remote && names && super::valid_name(&name) => {
                    (format!("\u{1}{name}").into_bytes(), false)
                }
                Ok(Command::Send(data))
                    if local && remote && data.len() <= MAX && !data.is_empty() =>
                {
                    (data, true)
                }
                Ok(Command::Model(mut data)) if local && remote && rejoin && data.len() < MAX => {
                    data.insert(0, super::models::TAG);
                    (data, false)
                }
                Ok(Command::Sync(mut data)) if local && remote && sync && data.len() < MAX => {
                    data.insert(0, 2);
                    (data, false)
                }
                #[cfg(test)]
                Ok(Command::Interrupt) => return Err("synthetic link failure".into()),
                Err(TryRecvError::Disconnected) => {
                    tls.send_close_notify();
                    let _ = tls.write_tls(&mut socket);
                    return Ok(());
                }
                Err(TryRecvError::Empty)
                    if rejoin && *paired && heartbeat.elapsed() >= Duration::from_secs(30) =>
                {
                    heartbeat = Instant::now();
                    (vec![3], false)
                }
                Err(TryRecvError::Empty) => (Vec::new(), false),
                _ => return Err("Invalid command".into()),
            };
            if !payload.is_empty() || ack_pending {
                payload.splice(0..0, (payload.len() as u32).to_be_bytes());
                outbound = Some((payload, 0, manual));
                progress = Instant::now();
                socket.set_nonblocking(true)?;
            }
        }
        let mut stalled = false;
        if let Some((data, pos, manual)) = &mut outbound {
            if !tls.wants_write() && *pos < data.len() {
                let end = (*pos + 16384).min(data.len());
                tls.writer().write_all(&data[*pos..end])?;
                *pos = end;
            }
            match tls.write_tls(&mut socket) {
                Ok(0) => return Err("Closed while sending".into()),
                Ok(_) => progress = Instant::now(),
                Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                    if progress.elapsed() > Duration::from_secs(10) {
                        return Err("Transfer stalled".into());
                    }
                    stalled = true
                }
                Err(e) => return Err(e.into()),
            }
            if *pos == data.len() && !tls.wants_write() {
                if *manual {
                    report(Event::Sent)
                }
                outbound = None;
                socket.set_nonblocking(false)?;
            }
        }
        match tls.read_tls(&mut socket) {
            Ok(0) => return Err("network connection lost".into()),
            Ok(_) => {
                heard = Instant::now();
                tls.process_new_packets()?;
            }
            Err(e)
                if matches!(
                    e.kind(),
                    io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut
                ) =>
            {
                if stalled {
                    thread::sleep(Duration::from_millis(5));
                }
            }
            Err(e) => return Err(e.into()),
        }
        loop {
            match tls.reader().read(&mut buffer) {
                Ok(0) => return Ok(()),
                Ok(n) => pending.extend_from_slice(&buffer[..n]),
                Err(e) if e.kind() == io::ErrorKind::WouldBlock => break,
                Err(e) => return Err(e.into()),
            }
            while pending.len() >= 4 {
                let len = u32::from_be_bytes(pending[..4].try_into()?) as usize;
                if len > MAX || len > 0 && (!local || !remote) {
                    return Err("unconfirmed or oversized".into());
                }
                if pending.len() < 4 + len {
                    break;
                }
                if len == 0 {
                    if remote {
                        return Err("duplicate approval".into());
                    }
                    remote = true;
                    if local {
                        *paired = true;
                        report(Event::Ready { names })
                    }
                } else if rejoin && len == 1 && pending[4] == 3 {
                    // Authenticated idle heartbeat.
                } else if sync && pending[4] == 2 {
                    report(Event::Sync(pending[5..4 + len].to_vec()));
                } else if names && pending[4] == 1 {
                    if len <= 161
                        && let Ok(name) = std::str::from_utf8(&pending[5..4 + len])
                        && super::valid_name(name)
                    {
                        report(Event::Name(name.to_owned()))
                    }
                } else {
                    report(Event::Received(pending[4..4 + len].to_vec()))
                }
                pending.drain(..4 + len);
            }
        }
    }
}
