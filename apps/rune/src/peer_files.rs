//! Manual binary transfer. No model, chat history or automatic disk writes.
use super::*;
use rune::{FileDialogOptions, FileHandle};

#[cfg(not(target_arch = "wasm32"))]
const LIMIT: usize = MAX - 194;
#[cfg(target_arch = "wasm32")]
const LIMIT: usize = 5 * 1024 * 1024;
pub(super) const MAGIC: u8 = 4;

#[derive(Default)]
pub(super) struct Transfer {
    busy: bool,
    incoming: Option<(String, Vec<u8>)>,
}

impl Transfer {
    pub(super) fn pending(&self) -> bool {
        self.incoming.is_some()
    }
}
fn allowed(name: &str) -> bool {
    let n = name.to_lowercase();
    let stem = n.split('.').next().unwrap_or("");
    !name.is_empty()
        && name.len() <= 192
        && name.trim() == name
        && !name.starts_with('.')
        && !name.ends_with('.')
        && name
            .chars()
            .all(|c| c.is_alphanumeric() || " -_.()".contains(c))
        && !matches!(
            stem,
            "con"
                | "prn"
                | "aux"
                | "nul"
                | "credentials"
                | "id_rsa"
                | "id_ed25519"
                | "id_ecdsa"
                | "id_dsa"
        )
        && !((stem.starts_with("com") || stem.starts_with("lpt"))
            && stem.chars().count() == 4
            && stem.ends_with(char::is_numeric))
        && !matches!(
            n.rsplit('.').next(),
            Some(
                "key"
                    | "pem"
                    | "jks"
                    | "keystore"
                    | "pfx"
                    | "p12"
                    | "gguf"
                    | "ggml"
                    | "safetensors"
                    | "onnx"
                    | "pt"
                    | "pth"
                    | "ckpt"
                    | "tflite"
                    | "mlmodel"
                    | "mlpackage"
            )
        )
        && !(n.ends_with(".bin")
            && ["pytorch_model", "model", "ggml", "whisper"]
                .iter()
                .any(|x| n.starts_with(x)))
}

pub(super) fn encode(name: &str, bytes: &[u8]) -> Result<Vec<u8>, String> {
    if !allowed(name) {
        return Err("Private, unsupported or unsafe file name.".into());
    }
    if bytes.len() > LIMIT {
        return Err(format!("File exceeds {} bytes.", LIMIT));
    }
    let mut out = Vec::with_capacity(2 + name.len() + bytes.len());
    out.extend([MAGIC, name.len() as u8]);
    out.extend_from_slice(name.as_bytes());
    out.extend_from_slice(bytes);
    Ok(out)
}
pub(super) fn unpack(data: &[u8]) -> Option<(&str, &[u8])> {
    let [MAGIC, n, body @ ..] = data else {
        return None;
    };
    let (name, bytes) = body.split_at_checked(*n as usize)?;
    let name = std::str::from_utf8(name).ok()?;
    (allowed(name) && bytes.len() <= LIMIT).then_some((name, bytes))
}

impl Devices {
    pub(super) fn received_file(&mut self, data: Vec<u8>) {
        if !self.paired() {
            return;
        }
        if self.file.incoming.is_some() {
            self.status = "Review the previous file first. Ask the sender to retry.".into();
            return;
        }
        let Some((name, bytes)) = unpack(&data) else {
            self.status = "Rejected invalid file.".into();
            return;
        };
        self.file.incoming = Some((name.into(), bytes.to_vec()));
        self.status = "Review the file before saving. Never run untrusted files.".into();
    }
}

impl State {
    fn transfer_file(&mut self, tx: &mut rune::Tx, save: bool) {
        let d = &mut self.devices;
        if d.file.busy || !d.paired() || save != d.file.incoming.is_some() {
            return;
        }
        d.file.busy = true;
        let epoch = d.epoch;
        let opts = FileDialogOptions {
            title: if save {
                "Save received file"
            } else {
                "Send one file to paired device"
            }
            .into(),
            file_name: d
                .file
                .incoming
                .as_ref()
                .map(|(n, _)| format!("received-{n}.download")),
            add_to_recent: false,
            ..Default::default()
        };
        let picked = move |s: &mut State, res: rune::FileHandlesResult, _: &mut rune::Tx| {
            let d = &mut s.devices;
            if d.epoch != epoch {
                return;
            }
            d.file.busy = false;
            if !d.paired() {
                return;
            }
            match res {
                Ok(Some(mut list)) if list.len() == 1 => {
                    let bytes = if save {
                        let Some((_, b)) = &d.file.incoming else {
                            return;
                        };
                        Some(b.clone())
                    } else {
                        None
                    };
                    d.file.busy = true;
                    let handle = s.handle.clone();
                    let work = io(list.pop().unwrap(), bytes);
                    let finish = move |result: Result<Option<Vec<u8>>, String>| {
                        handle.update(move |s, _| {
                            let d = &mut s.devices;
                            if d.epoch != epoch {
                                return;
                            }
                            d.file.busy = false;
                            match result {
                                Err(e) => d.status = e,
                                Ok(None) => {
                                    d.file.incoming = None;
                                    d.status = "File saved.".into()
                                }
                                Ok(Some(data)) if d.paired() => {
                                    if d.enqueue(Command::Send(data)) {
                                        d.status = "Sending file…".into()
                                    }
                                }
                                _ => d.status = "Disconnected. Select the file again.".into(),
                            }
                        })
                    };
                    #[cfg(not(target_arch = "wasm32"))]
                    std::thread::spawn(move || {
                        finish(library_net::blocking(work));
                    });
                    #[cfg(target_arch = "wasm32")]
                    wasm_bindgen_futures::spawn_local(async move {
                        finish(work.await);
                    });
                }
                Ok(None) => (),
                Ok(Some(_)) => d.status = "Select one file.".into(),
                Err(_) => d.status = "File picker unavailable.".into(),
            }
        };
        if save {
            tx.pick_save_file(opts, move |s: &mut State, r, tx| {
                picked(s, r.map(|v| v.map(|f| vec![f])), tx)
            })
        } else {
            tx.pick_files(opts, picked)
        }
    }
}
async fn io(file: FileHandle, save: Option<Vec<u8>>) -> Result<Option<Vec<u8>>, String> {
    if let Some(bytes) = save {
        #[cfg(not(target_arch = "wasm32"))]
        let result = file.write_bytes(&bytes);
        #[cfg(target_arch = "wasm32")]
        let result = file.write(&bytes).await;
        result.map_err(|_| "Save failed. Check destination.")?;
        return Ok(None);
    }
    if !allowed(file.name()) {
        return Err("Private or unsupported file name.".into());
    }
    #[cfg(not(target_arch = "wasm32"))]
    let bytes = file.read_range_bytes(0, LIMIT + 1);
    #[cfg(target_arch = "wasm32")]
    let bytes = file.read_range(0, LIMIT + 1).await;
    encode(file.name(), &bytes.map_err(|_| "Read failed.")?).map(Some)
}
pub(super) fn view(s: &State) -> El {
    let f = &s.devices.file;
    let hint = |v: String| text(v).wrap().color(tok::theme(s.dark).text);
    if f.busy {
        return hint("File operation in progress…".into());
    }
    if let Some((name, b)) = &f.incoming {
        return col()
            .gap(6.)
            .child(hint(format!("Incoming · {name} · {} bytes", b.len())))
            .child(
                button("peer-save", "Save as…", true, s.dark, |_| {})
                    .on_press(|s: &mut State, tx: &mut rune::Tx| s.transfer_file(tx, true)),
            )
            .child(button("peer-discard", "Discard file", false, s.dark, |s| {
                s.devices.file.incoming = None;
                s.devices.status = "File discarded.".into()
            }));
    }
    col()
        .gap(6.)
        .child(hint(format!(
            "Choose only non-sensitive files up to {} KiB. Selection sends immediately.",
            LIMIT / 1024
        )))
        .child(
            button("peer-send", "Send file…", false, s.dark, |_| {})
                .on_press(|s: &mut State, tx: &mut rune::Tx| s.transfer_file(tx, false)),
        )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn binary_review_is_bound_to_pairing() {
        let mut d = Devices::default();
        let data = encode("проєкт.zip", &[0, 255, 1]).unwrap();
        d.event(Event::Received(data.clone()));
        assert!(d.file.incoming.is_none());
        d.ready = true;
        d.approved = true;
        d.event(Event::Received(data));
        d.event(Event::Received(encode("replace.txt", &[]).unwrap()));
        assert_eq!(
            d.file.incoming,
            Some(("проєкт.zip".into(), vec![0, 255, 1]))
        );
        assert!(d.incoming.is_empty());
        d.end();
        assert!(d.file.incoming.is_none());
    }
    #[test]
    fn reject_private_paths_and_oversize() {
        for name in [
            "",
            "..",
            "../x",
            "a:b",
            "a\\b",
            "NUL.txt",
            "com1",
            "model.bin",
            "x.GGUF",
            ".env",
            "x.key",
            "a\u{202e}txt",
        ] {
            assert!(!allowed(name), "{name}")
        }
        assert!(unpack(&[MAGIC, 3, b'x']).is_none());
        assert!(unpack(&[MAGIC, 2, b'.', b'.']).is_none());
        assert!(encode("a", &vec![0; LIMIT + 1]).is_err());
        assert!(unpack(&encode("a", &vec![0; LIMIT]).unwrap()).is_some());
    }
}
