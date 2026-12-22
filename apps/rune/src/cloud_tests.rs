use super::*;
use library_net::blocking;
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
#[test]
fn real_loopback_saves_in_progress_and_final_then_restores_without_execution() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}/data", listener.local_addr().unwrap());
    listener.set_nonblocking(true).unwrap();
    let stop = Arc::new(AtomicBool::new(false));
    let closed = stop.clone();
    let server = std::thread::spawn(move || {
        let mut blobs: HashMap<String, (Vec<u8>, String)> = HashMap::new();
        let mut writes = 0;
        let mut created = false;
        let began = std::time::Instant::now();
        while !closed.load(Ordering::SeqCst) && began.elapsed() < Duration::from_secs(60) {
            let Ok((mut stream, _)) = listener.accept() else {
                std::thread::sleep(Duration::from_millis(5));
                continue;
            };
            // On Windows an accepted socket can inherit the nonblocking listener mode.
            stream.set_nonblocking(false).unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut r = BufReader::new(&stream);
            let mut first = String::new();
            r.read_line(&mut first).unwrap();
            let mut lines = first.split_whitespace();
            let method = lines.next().unwrap();
            let path = lines.next().unwrap().to_owned();
            assert!(path.starts_with("/data/Mygent/"));
            let mut head = String::new();
            loop {
                let mut l = String::new();
                assert!(r.read_line(&mut l).unwrap() > 0);
                if l == "\r\n" {
                    break;
                }
                head.push_str(&l.to_ascii_lowercase());
            }
            let n = head
                .lines()
                .find_map(|l| l.strip_prefix("content-length: "))
                .map_or(0, |s| s.parse().unwrap());
            let mut data = vec![0; n];
            r.read_exact(&mut data).unwrap();
            let mut tag = String::new();
            let mut body = vec![];
            let status = match method {
                "GET" => {
                    if let Some((v, t)) = blobs.get(&path) {
                        tag = t.clone();
                        body = v.clone();
                        200
                    } else {
                        404
                    }
                }
                "MKCOL" => {
                    created = true;
                    201
                }
                "PUT" => {
                    assert!(created && data.starts_with(b"MGB1"));
                    for secret in [
                        b"private history".as_slice(),
                        b"private code",
                        b"system instructions",
                    ] {
                        assert!(!data.windows(secret.len()).any(|v| v == secret));
                    }
                    if let Some((_, prev)) = blobs.get(&path) {
                        assert!(head.contains(&format!("if-match: {prev}")));
                    } else {
                        assert!(head.contains("if-none-match: *"))
                    }
                    writes += 1;
                    tag = format!("\"{writes}\"");
                    blobs.insert(path, (data, tag.clone()));
                    201
                }
                _ => panic!(),
            };
            write!(stream,"HTTP/1.1 {status} Test\r\nConnection: close\r\nContent-Length: {}\r\nETag: {tag}\r\n\r\n",body.len()).unwrap();
            stream.write_all(&body).unwrap();
        }
        writes
    });
    let auth = Access {
        base,
        token: String::new(),
        pass: storage::random_id().unwrap(),
    };
    let mut c = Chat::default();
    c.backup.id = storage::random_id().unwrap();
    c.backup
        .code
        .push(("main.rs".into(), "private code".into()));
    c.pending = true;
    c.messages.push(Message {
        role: "user".into(),
        content: "private history".into(),
    });
    let prompt = Message {
        role: "system".into(),
        content: "system instructions".into(),
    };
    c.backup.capture(&[prompt.clone(), c.messages[0].clone()]);
    c.backup.capture(&[prompt, c.messages[0].clone()]);
    let id = c.backup.id.clone();
    let job = |chat: &Chat, previous: Option<String>| {
        Job::Put(id.clone(), Snapshot::read(chat), previous)
    };
    let pending = blocking(auth.clone().run(job(&c, None)))
        .unwrap()
        .index
        .unwrap()[&id]
        .clone();
    assert!(pending.pending);
    let interrupted = blocking(auth.clone().run(Job::Read(pending.clone())))
        .unwrap()
        .restore
        .unwrap()
        .restore();
    assert_eq!(interrupted.draft, "private history");
    assert!(!interrupted.pending && interrupted.messages.is_empty());
    c.pending = false;
    c.messages.push(Message {
        role: "assistant".into(),
        content: "done".into(),
    });
    let final_edition = blocking(auth.clone().run(job(&c, Some(pending.digest.clone()))))
        .unwrap()
        .index
        .unwrap()[&id]
        .clone();
    assert!(!final_edition.pending);
    let copy = blocking(auth.clone().run(Job::Read(final_edition.clone())))
        .unwrap()
        .restore
        .unwrap()
        .restore();
    assert_eq!(copy.messages.len(), 2);
    assert_eq!(copy.backup.prompts.len(), 2);
    assert_eq!(copy.backup.requests, vec![vec![0, 1], vec![0, 1]]);
    assert_eq!(copy.backup.code[0].1, "private code");
    assert!(copy.backup.id.is_empty() && copy.authors[0] == "Imported");
    assert!(blocking(auth.clone().run(job(&c, None))).is_ok());
    c.project = "different".into();
    assert!(blocking(auth.clone().run(job(&c, Some(pending.digest)))).is_err());
    // Enable a second chat during an active turn and complete it before the
    // first checkpoint returns. The save hook must flush the queued final state.
    let mut rt = app().headless_runtime((375., 812.), rune::Env::default());
    rt.state.cloud.access = Some(auth.clone());
    rt.state.chats[0].pending = true;
    rt.state.chats[0].messages.push(Message {
        role: "user".into(),
        content: "queued".into(),
    });
    rt.state.toggle_cloud();
    assert!(rt.state.cloud.busy);
    let key = rt.state.chats[0].backup.id.clone();
    rt.state.receive(0, Ok("finished".into()));
    let start = std::time::Instant::now();
    while rt.state.cloud.busy && start.elapsed() < Duration::from_secs(18) {
        rt.frame(start.elapsed().as_secs_f64());
        std::thread::sleep(Duration::from_millis(25));
    }
    assert!(!rt.state.cloud.busy && !rt.state.cloud.index[&key].pending);
    assert_eq!(rt.state.cloud.index[&key].turns, 2);
    let wrong = Access {
        pass: storage::random_id().unwrap(),
        ..auth
    };
    assert!(blocking(wrong.run(Job::Read(final_edition))).is_err());
    stop.store(true, Ordering::SeqCst);
    assert_eq!(server.join().unwrap(), 8)
}
#[test]
fn backup_controls_are_available_on_narrow_rune_screens() {
    let mut rt = app().headless_runtime((375., 812.), rune::Env::default());
    rt.state.cloud.open = true;
    rt.frame(0.);
    assert!(rt.find("cloud-url").is_some() && rt.find("cloud-unlock").is_some());
    assert!(rt.state.chats[0].backup.id.is_empty());
}

#[test]
fn saved_copy_updates_only_for_the_included_version() {
    let mut backup = Backup {
        code: vec![("test.rs".into(), "old".into())],
        ..Default::default()
    };
    assert!(!backup.update_saved_copy("test.rs", "old", "new"));
    backup.id = "active".into();
    assert!(!backup.update_saved_copy("other.rs", "old", "new"));
    assert!(!backup.update_saved_copy("test.rs", "different source", "new"));
    assert!(backup.update_saved_copy("test.rs", "old", "new"));
    assert_eq!(backup.code[0].1, "new");
    assert_eq!(backup.revision, 1);
}

#[test]
fn portable_webdav_capacity_conflicts_and_settings() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("dav+http://{}/data", listener.local_addr().unwrap());
    let stop = Arc::new(AtomicBool::new(false));
    let closed = stop.clone();
    listener.set_nonblocking(true).unwrap();
    let server = std::thread::spawn(move || {
        let mut blobs = HashMap::<String, Vec<u8>>::new();
        let mut writes = 0;
        let mut scans = 0;
        let began = std::time::Instant::now();
        while !closed.load(Ordering::SeqCst) && began.elapsed() < Duration::from_secs(45) {
            let Ok((mut stream, _)) = listener.accept() else {
                std::thread::sleep(Duration::from_millis(2));
                continue;
            };
            stream.set_nonblocking(false).unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(4)))
                .unwrap();
            let mut r = BufReader::new(&stream);
            let mut first = String::new();
            r.read_line(&mut first).unwrap();
            let mut lines = first.split_whitespace();
            let method = lines.next().unwrap();
            let path = lines.next().unwrap().to_owned();
            let mut head = String::new();
            loop {
                let mut l = String::new();
                assert!(r.read_line(&mut l).unwrap() > 0);
                if l == "\r\n" {
                    break;
                }
                head.push_str(&l.to_ascii_lowercase())
            }
            let n = head
                .lines()
                .find_map(|l| l.strip_prefix("content-length: "))
                .map_or(0, |s| s.parse().unwrap());
            let mut data = vec![0; n];
            r.read_exact(&mut data).unwrap();
            let body = match method {
                "PROPFIND" => {
                    scans += 1;
                    let quota = if scans == 1 { 1 } else { 2000000 };
                    let entries = blobs
                        .keys()
                        .map(|k| {
                            format!(
                                r#"<response><href>{k}</href><getetag>"v1"</getetag></response>"#
                            )
                        })
                        .collect::<String>();
                    format!(r#"<multistatus xmlns="DAV:"><response><href>/data/Mygent/</href><quota-available-bytes>{quota}</quota-available-bytes></response>{entries}</multistatus>"#).into_bytes()
                }
                "PUT" => {
                    assert!(head.contains("if-none-match: *") && scans > 1);
                    let raw = std::str::from_utf8(&data).unwrap();
                    assert!(
                        raw.contains("mygent-checkpoint-v1")
                            && !raw.contains("personal")
                            && !raw.contains("Writer")
                    );
                    writes += 1;
                    blobs.insert(path, data);
                    vec![]
                }
                "GET" => blobs[&path].clone(),
                _ => panic!("unexpected method"),
            };
            write!(stream,"HTTP/1.1 200 OK\r\nETag: \"v1\"\r\nConnection: close\r\nContent-Length: {}\r\n\r\n",body.len()).unwrap();
            stream.write_all(&body).unwrap()
        }
        writes
    });
    let a = Access {
        base,
        pass: storage::random_id().unwrap(),
        token: String::new(),
    };
    let id = "b".repeat(32);
    let mut c = Chat::default();
    c.pending = true;
    c.messages.push(Message {
        role: "user".into(),
        content: "personal".into(),
    });
    let put = |prev| Job::Put(id.clone(), Snapshot::read(&c), prev);
    assert!(
        blocking(a.clone().run(put(None)))
            .err()
            .unwrap()
            .contains("Storage full")
    );
    let entry = blocking(a.clone().run(put(None))).unwrap().index.unwrap()[&id].clone();
    assert!(blocking(a.clone().run(put(Some("stale".into())))).is_err());
    let mut wrong = a.clone();
    wrong.pass = "incorrect-passphrase".into();
    assert!(blocking(wrong.run(put(Some(entry.digest.clone())))).is_err());
    assert_eq!(
        blocking(a.clone().run(Job::Read(entry)))
            .unwrap()
            .restore
            .unwrap()
            .restore()
            .draft,
        "personal"
    );
    let mut book = profiles::Book::default();
    book.fixture();
    let cfg = storage::Settings {
        kind: "mygent-settings".into(),
        version: 1,
        dark: true,
        agents: book.for_cloud(),
    };
    blocking(a.clone().run(Job::SaveSettings(cfg, None))).unwrap();
    let idx = blocking(a.clone().run(Job::Check)).unwrap().index.unwrap();
    assert_eq!(idx.len(), 2);
    let saved = blocking(a.run(Job::Read(idx[storage::SETTINGS].clone())))
        .unwrap()
        .settings
        .unwrap();
    assert!(saved.dark && saved.agents.len() == 1);
    stop.store(true, Ordering::SeqCst);
    assert_eq!(server.join().unwrap(), 2)
}
