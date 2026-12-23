//! Local Whisper runs in a dedicated browser worker. No audio enters Rune state.
use super::*;
use wasm_bindgen::prelude::*;

#[wasm_bindgen(inline_js = r#"
let current, speech
export async function voiceStart(op) {
  const ticket = current = {}
  try {
    speech ??= await import(new URL('./speech.js', document.baseURI).href)
    if (ticket !== current) throw Error('Voice input cancelled.')
    return await speech.runeVoice(op)
  } catch(error) {
    throw String(error?.message || 'Local speech unavailable.')
  }
}
export function voiceEnd(cancel) {
  if (cancel) current = null
  speech?.endRuneVoice(cancel)
}
"#)]
extern "C" {
    #[wasm_bindgen(catch)]
    async fn voiceStart(op: &str) -> Result<JsValue, JsValue>;
    fn voiceEnd(cancel: bool);
}

#[derive(Default)]
pub(super) struct Voice {
    epoch: u64,
    pub(super) op: Option<&'static str>,
    model: Option<String>,
    note: String,
}
impl Voice {
    pub(super) fn cancel(&mut self) {
        if self.op.take().is_some() {
            voiceEnd(true)
        }
        self.epoch += 1;
        self.note.clear();
    }
}
impl State {
    fn start_voice(&mut self, op: &'static str) {
        if self.voice.op.is_some() || self.chats[self.active].pending {
            return;
        }
        self.voice.epoch += 1;
        let epoch = self.voice.epoch;
        let chat = self.active;
        self.voice.op = Some(op);
        self.voice.note.clear();
        let handle = self.handle.clone();
        wasm_bindgen_futures::spawn_local(async move {
            let result = voiceStart(op).await;
            let result = result
                .map(|v| v.as_string().unwrap_or_default())
                .map_err(|e| {
                    e.as_string()
                        .unwrap_or_else(|| "Voice input unavailable.".into())
                });
            handle.update(move |s, _| {
                if s.voice.epoch != epoch || s.active != chat {
                    return;
                }
                s.voice.op = None;
                match result {
                    Err(e) => {
                        s.voice.note = e;
                        s.voice.model = None;
                    }
                    Ok(text) if op == "record" => {
                        if text.trim().is_empty() {
                            s.voice.note = "No words detected.".into();
                            return;
                        }
                        let old = &s.edit.text;
                        let draft = if old.is_empty() {
                            text
                        } else {
                            format!("{old} {text}")
                        };
                        s.edit = TextEdit::new(draft);
                        s.nav.tools = false;
                        s.save();
                    }
                    Ok(model) => s.voice.model = Some(model),
                }
            });
        });
    }
}

pub(super) fn panel(s: &State) -> El {
    let voice = &s.voice;
    let t = tok::theme(s.dark);
    let mut out = col().gap(4.).w_full();
    if let Some(op) = voice.op {
        if op == "record" {
            out = out.child(button(
                "voice-stop",
                "Stop & transcribe",
                true,
                s.dark,
                |s| {
                    voiceEnd(false);
                    s.voice.op = Some("finish")
                },
            ));
        } else {
            let status = match op {
                "install" => "Downloading & verifying Whisper…",
                "finish" => "Transcribing locally…",
                _ => "Checking voice models…",
            };
            out = out.child(text(status).wrap().color(t.text_secondary));
        }
        return out.child(button(
            "voice-cancel",
            "Cancel voice input",
            false,
            s.dark,
            |s| s.voice.cancel(),
        ));
    }
    if !voice.note.is_empty() {
        out = out.child(text(voice.note.clone()).wrap().color(t.text_secondary))
    }
    let (label, op) = match voice.model.as_deref() {
        None => ("Voice input · check local models", "status"),
        Some("") => ("Download Whisper Tiny · 42 MiB", "install"),
        Some(repo) => {
            out = out.child(
                text(format!("{repo} · local · up to 30 s"))
                    .wrap()
                    .color(t.text_secondary),
            );
            ("Dictate into draft", "record")
        }
    };
    out.child(button("voice-start", label, false, s.dark, move |s| {
        s.start_voice(op)
    }))
}
