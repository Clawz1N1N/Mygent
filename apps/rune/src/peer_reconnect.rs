//! Resume a verified live pairing, never an invitation or saved device name.
//! Only public ephemeral certificates cross the initial TLS tunnel. Neither
//! private key nor sync grants are persisted after the pairing ends.
use super::*;
use rustls::{Stream, server::WebPkiClientVerifier};
pub(super) const OFFER: &[u8] = b"mygent-sync-retry-v1";
const RESUME: &[u8] = b"mygent-rejoin-v1";

pub(super) struct Peer {
    addr: SocketAddr,
    pinned: CertificateDer<'static>,
    config: Config,
}
enum Config {
    Server(Arc<ServerConfig>),
    Client(Arc<ClientConfig>),
}

// Exchange an identity inside the invitation channel. Its binding to that
// channel is confirmed by both people comparing the TLS exporter afterwards.
fn exchange(stream: &mut (impl Read + Write), cert: &[u8]) -> Result<CertificateDer<'static>> {
    stream.write_all(&(cert.len() as u16).to_be_bytes())?;
    stream.write_all(cert)?;
    stream.flush()?;
    let mut count = [0; 2];
    stream.read_exact(&mut count)?;
    let n = u16::from_be_bytes(count) as usize;
    if !(1..=4096).contains(&n) {
        return Err("invalid pairing certificate length".into());
    }
    let mut bytes = vec![0; n];
    stream.read_exact(&mut bytes)?;
    Ok(bytes.into())
}
impl Peer {
    pub(super) fn exchange(socket: &mut TcpStream, tls: &mut Connection) -> Result<Self> {
        let key = rcgen::generate_simple_self_signed(vec![NAME.to_owned()])?;
        let cert = key.cert.der().clone();
        let private = PrivatePkcs8KeyDer::from(key.signing_key.serialize_der());
        let pinned = match tls {
            Connection::Server(conn) => exchange(&mut Stream::new(conn, socket), &cert)?,
            Connection::Client(conn) => exchange(&mut Stream::new(conn, socket), &cert)?,
        };
        let mut roots = RootCertStore::empty();
        roots.add(pinned.clone())?;
        let (addr, config) = match tls {
            Connection::Server(_) => {
                let verifier =
                    WebPkiClientVerifier::builder_with_provider(Arc::new(roots), provider())
                        .build()?;
                let mut server = ServerConfig::builder_with_provider(provider())
                    .with_protocol_versions(&[&TLS13])?
                    .with_client_cert_verifier(verifier)
                    .with_single_cert(vec![cert], private.into())?;
                server.alpn_protocols = vec![RESUME.to_vec()];
                server.send_tls13_tickets = 0;
                (socket.local_addr()?, Config::Server(Arc::new(server)))
            }
            Connection::Client(_) => {
                let mut client = ClientConfig::builder_with_provider(provider())
                    .with_protocol_versions(&[&TLS13])?
                    .with_root_certificates(roots)
                    .with_client_auth_cert(vec![cert], private.into())?;
                client.alpn_protocols = vec![RESUME.to_vec()];
                client.resumption = rustls::client::Resumption::disabled();
                (socket.peer_addr()?, Config::Client(Arc::new(client)))
            }
        };
        Ok(Self {
            addr,
            pinned,
            config,
        })
    }
    fn authenticate(&self, mut socket: TcpStream) -> Result<(TcpStream, Connection)> {
        let mut tls: Connection = match &self.config {
            Config::Server(cfg) => ServerConnection::new(cfg.clone())?.into(),
            Config::Client(cfg) => ClientConnection::new(cfg.clone(), NAME.try_into()?)?.into(),
        };
        handshake(&mut socket, &mut tls)?;
        if tls.alpn_protocol() != Some(RESUME)
            || tls.peer_certificates().and_then(|c| c.first()) != Some(&self.pinned)
        {
            return Err("unexpected peer".into());
        }
        // Client must see the server's confirmation after client auth.
        match &mut tls {
            Connection::Server(s) => {
                let mut stream = Stream::new(s, &mut socket);
                stream.write_all(&[1])?;
                stream.flush()?;
            }
            Connection::Client(c) => {
                let mut ok = [0; 1];
                Stream::new(c, &mut socket).read_exact(&mut ok)?;
                if ok != [1] {
                    return Err("peer declined".into());
                }
            }
        }
        Ok((socket, tls))
    }
    pub(super) fn retry(&self, commands: &Receiver<Command>) -> Result<(TcpStream, Connection)> {
        let began = Instant::now();
        let mut listener = None;
        let mut delay = Duration::from_millis(200);
        let mut next = Instant::now();
        loop {
            // A fresh queue is created for the new link. Never replay commands,
            // manual transfers or scope changes from the interrupted transport.
            loop {
                match commands.try_recv() {
                    Ok(_) => continue,
                    Err(TryRecvError::Disconnected) => return Err("retry cancelled".into()),
                    Err(TryRecvError::Empty) => break,
                }
            }
            if began.elapsed() >= LIFE {
                return Err("retry expired".into());
            }
            thread::sleep(Duration::from_millis(100));
            if Instant::now() < next {
                continue;
            }
            let socket = match &self.config {
                Config::Server(_) => {
                    if listener.is_none() {
                        if let Ok(l) = TcpListener::bind(self.addr) {
                            l.set_nonblocking(true)?;
                            listener = Some(l)
                        } else {
                            next = Instant::now() + Duration::from_secs(1);
                            continue;
                        }
                    }
                    match listener.as_ref().unwrap().accept() {
                        Ok((sock, _)) => sock,
                        Err(e) if e.kind() == io::ErrorKind::WouldBlock => continue,
                        Err(e) => return Err(e.into()),
                    }
                }
                Config::Client(_) => {
                    next = Instant::now() + delay;
                    delay = (delay * 2).min(Duration::from_secs(10));
                    let Ok(sock) = TcpStream::connect_timeout(&self.addr, Duration::from_secs(3))
                    else {
                        continue;
                    };
                    sock
                }
            };
            if let Ok(link) = self.authenticate(socket) {
                return Ok(link);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    fn pair() -> (Peer, Peer) {
        let (tx, rx) = mpsc::channel();
        let (_commands, commands) = mpsc::channel();
        let server = thread::spawn(move || {
            let (mut sock, mut tls) =
                accept("127.0.0.1:0", &|event| tx.send(event).unwrap(), &commands).unwrap();
            handshake(&mut sock, &mut tls).unwrap();
            Peer::exchange(&mut sock, &mut tls).unwrap()
        });
        let Event::Offer(code) = rx.recv_timeout(Duration::from_secs(4)).unwrap() else {
            panic!()
        };
        let (mut sock, mut tls) = connect(&code).unwrap();
        handshake(&mut sock, &mut tls).unwrap();
        let client = Peer::exchange(&mut sock, &mut tls).unwrap();
        (server.join().unwrap(), client)
    }
    #[test]
    fn reject_another_verified_pair_on_the_same_address() {
        let (server, _) = pair();
        let (_, different) = pair();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let destination = listener.local_addr().unwrap();
        let attempt = thread::spawn(move || server.authenticate(listener.accept().unwrap().0));
        let client = different.authenticate(TcpStream::connect(destination).unwrap());
        assert!(attempt.join().unwrap().is_err() && client.is_err());
    }
}
