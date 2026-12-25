//! Local synthesized notifications. A single timer serves all unanswered chats.
//! A timer never owns a question, calls a model or reads chat contents.
use super::*;
use rune::prefs::Prefs;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Event {
    Question,
    Done,
    Error,
    Switch,
}
const EVENTS: [(Event, &str); 4] = [
    (Event::Question, "Question"),
    (Event::Done, "Final answer"),
    (Event::Error, "Error"),
    (Event::Switch, "Model switch"),
];
#[derive(Clone, Copy, Serialize, Deserialize)]
struct Tone {
    enabled: bool,
    volume: u8,
    seconds: u16,
}
#[derive(Serialize, Deserialize)]
struct Config([Tone; 4]);
impl Default for Config {
    fn default() -> Self {
        let base = Tone {
            enabled: true,
            volume: 55,
            seconds: 1,
        };
        Self([
            Tone {
                seconds: 10,
                ..base
            },
            base,
            base,
            base,
        ])
    }
}
pub(crate) struct Panel {
    prefs: Prefs,
    config: Config,
    last: [Option<u64>; 4],
    open: bool,
    failed: bool,
    timer: u64,
    armed: bool,
    #[cfg(not(target_arch = "wasm32"))]
    wake: Option<std::sync::mpsc::Sender<()>>,
}
impl Panel {
    pub(crate) fn new() -> Self {
        #[cfg(test)]
        let prefs = Prefs::memory();
        #[cfg(not(test))]
        let prefs = Prefs::open("app.mygent.rune.sounds");
        let mut config: Config = prefs
            .get::<String>("tones-v1")
            .and_then(|v| serde_json::from_str(&v).ok())
            .unwrap_or_default();
        for t in &mut config.0 {
            t.volume = t.volume.min(100);
        }
        Self {
            prefs,
            config,
            last: [None; 4],
            open: false,
            failed: false,
            timer: 0,
            armed: false,
            #[cfg(not(target_arch = "wasm32"))]
            wake: None,
        }
    }
    fn save(&mut self) {
        self.failed = self
            .prefs
            .set("tones-v1", &serde_json::to_string(&self.config).unwrap())
            .is_err()
    }
    fn allow(&mut self, e: Event, now: u64) -> Option<u8> {
        let i = e as usize;
        let t = self.config.0[i];
        if !t.enabled || t.volume == 0 {
            return None;
        }
        let cooldown = if e == Event::Question { 1 } else { t.seconds };
        if self.last[i].is_some_and(|at| now.saturating_sub(at) < u64::from(cooldown) * 1000) {
            return None;
        }
        self.last[i] = Some(now);
        Some(t.volume)
    }
}

pub(crate) fn unlock() {
    #[cfg(target_arch = "wasm32")]
    web::prime();
}
fn now() -> u64 {
    #[cfg(target_arch = "wasm32")]
    {
        web::clock() as u64
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        static START: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();
        START
            .get_or_init(std::time::Instant::now)
            .elapsed()
            .as_millis() as u64
    }
}
impl State {
    pub(crate) fn sound(&mut self, index: usize, e: Event) {
        let Some(chat) = self.chats.get_mut(index) else {
            return;
        };
        if e == Event::Question {
            chat.ringing = true;
        }
        if chat.muted {
            return;
        }
        if let Some(volume) = self.sounds.allow(e, now()) {
            play(e, volume)
        }
        if e == Event::Question && !self.sounds.armed {
            self.reset_reminder()
        }
    }
    pub(crate) fn questions_done(&mut self, index: usize) {
        if let Some(c) = self.chats.get_mut(index) {
            c.ringing = false;
        }
        if !self.chats.iter().any(|c| c.ringing && !c.muted) {
            self.reset_reminder()
        }
    }
    fn reset_reminder(&mut self) {
        let p = &mut self.sounds;
        p.timer = p.timer.wrapping_add(1);
        #[cfg(not(target_arch = "wasm32"))]
        drop(p.wake.take());
        #[cfg(target_arch = "wasm32")]
        web::cancelWait();
        let t = p.config.0[Event::Question as usize];
        p.armed = t.enabled
            && t.volume > 0
            && t.seconds > 0
            && self.chats.iter().any(|c| c.ringing && !c.muted);
        if !p.armed || cfg!(test) {
            return;
        }
        let generation = p.timer;
        let handle = self.handle.clone();
        let fire = move || handle.update(move |s, _| s.remind(generation));
        #[cfg(target_arch = "wasm32")]
        {
            let wait = web::wait(u32::from(t.seconds) * 1000);
            wasm_bindgen_futures::spawn_local(async move {
                if wait.await {
                    fire();
                }
            });
        }
        #[cfg(not(target_arch = "wasm32"))]
        {
            use std::sync::mpsc::{RecvTimeoutError, channel};
            let (tx, rx) = channel();
            p.wake = Some(tx);
            std::thread::spawn(move || {
                if rx.recv_timeout(std::time::Duration::from_secs(t.seconds.into()))
                    == Err(RecvTimeoutError::Timeout)
                {
                    fire();
                }
            });
        }
    }
    fn remind(&mut self, generation: u64) {
        if !self.sounds.armed || self.sounds.timer != generation {
            return;
        }
        self.sounds.armed = false;
        if let Some(i) = self.chats.iter().position(|c| c.ringing && !c.muted) {
            self.sound(i, Event::Question)
        }
    }
    fn toggle_mute(&mut self) {
        unlock();
        let c = &mut self.chats[self.active];
        c.muted = !c.muted;
        self.reset_reminder();
        self.save();
    }
    fn tweak(&mut self, e: Event, edit: impl FnOnce(&mut Tone)) {
        unlock();
        edit(&mut self.sounds.config.0[e as usize]);
        self.sounds.save();
        if e == Event::Question {
            self.reset_reminder()
        }
    }
}
pub(crate) fn view(s: &State) -> El {
    let p = &s.sounds;
    let muted = s.chats[s.active].muted;
    let label = |v: &str| text(v.to_owned()).wrap().color(tok::theme(s.dark).text);
    let mut out = col().gap(6.).w_full().child(
        row()
            .gap(6.)
            .child(button("tones", "Sounds", p.open, s.dark, |s| {
                unlock();
                s.sounds.open = !s.sounds.open
            }))
            .child(button(
                "tones-mute",
                if muted { "Unmute chat" } else { "Mute chat" },
                muted,
                s.dark,
                State::toggle_mute,
            )),
    );
    if !p.open {
        return out;
    }
    out = out.child(label(
        "Sound preferences apply on this device. Chat mute overrides every event.",
    ));
    if p.failed {
        out = out.child(label("Could not save sound settings."))
    }
    for (event, name) in EVENTS {
        let i = event as usize;
        let t = p.config.0[i];
        let key = |suffix: &str| format!("tone-{i}-{suffix}");
        let question = event == Event::Question;
        let period = if question { "Repeat" } else { "Cooldown" };
        out = out
            .child(label(name))
            .child(
                row()
                    .gap(5.)
                    .child(button(
                        &key("on"),
                        if t.enabled { "On" } else { "Off" },
                        t.enabled,
                        s.dark,
                        move |s| s.tweak(event, |t| t.enabled = !t.enabled),
                    ))
                    .child(button(
                        &key("preview"),
                        "Preview",
                        false,
                        s.dark,
                        move |s| {
                            unlock();
                            let t = s.sounds.config.0[i];
                            if t.enabled && !s.chats[s.active].muted {
                                play(event, t.volume)
                            }
                        },
                    )),
            )
            .child(
                row()
                    .gap(6.)
                    .child(button(&key("quieter"), "−", false, s.dark, move |s| {
                        s.tweak(event, |t| t.volume = t.volume.saturating_sub(5))
                    }))
                    .child(label(&format!("Volume {}%", t.volume)))
                    .child(button(&key("louder"), "+", false, s.dark, move |s| {
                        s.tweak(event, |t| t.volume = (t.volume + 5).min(100))
                    })),
            )
            .child(
                row()
                    .gap(6.)
                    .child(button(&key("less"), "−", false, s.dark, move |s| {
                        s.tweak(event, |t| t.seconds = t.seconds.saturating_sub(1))
                    }))
                    .child(label(&format!(
                        "{period} {}",
                        if t.seconds == 0 {
                            "off".to_string()
                        } else {
                            format!("{}s", t.seconds)
                        }
                    )))
                    .child(button(&key("more"), "+", false, s.dark, move |s| {
                        s.tweak(event, |t| t.seconds = t.seconds.saturating_add(1))
                    })),
            );
    }
    out
}
fn notes(e: Event) -> [f32; 2] {
    match e {
        Event::Question => [587.33, 880.],
        Event::Done => [523.25, 659.25],
        Event::Error => [392., 293.66],
        Event::Switch => [659.25, 587.33],
    }
}
#[cfg(target_arch = "wasm32")]
mod web {
    use wasm_bindgen::prelude::*;
    #[wasm_bindgen(inline_js = r#"
let audio
export function prime(){
  try{
    if(!audio||audio.state==='closed')audio=new AudioContext()
    if(audio.state==='suspended')audio.resume().catch(()=>{})
  }catch{}
}
export function clock(){return performance.now()}
let cancel
export function cancelWait(){cancel?.();cancel=undefined}
export function wait(ms){
  cancelWait()
  return new Promise(resolve=>{
    const id=setTimeout(()=>{cancel=undefined;resolve(true)},ms)
    cancel=()=>{clearTimeout(id);resolve(false)}
  })
}
export function notify(a,b,volume){
  if(!audio||audio.state!=='running')return
  for(const [i,hz] of [a,b].entries()){
    const o=audio.createOscillator(),g=audio.createGain(),t=audio.currentTime+i*.088
    o.frequency.value=hz
    g.gain.setValueAtTime(0,t)
    g.gain.linearRampToValueAtTime(volume*.0016,t+.012)
    g.gain.linearRampToValueAtTime(0,t+.14)
    o.connect(g).connect(audio.destination)
    o.start(t)
    o.stop(t+.15)
  }
}
"#)]
    extern "C" {
        pub fn prime();
        pub fn clock() -> f64;
        pub fn cancelWait();
        pub async fn wait(ms: u32) -> bool;
        pub fn notify(a: f32, b: f32, volume: u8);
    }
}
fn play(e: Event, volume: u8) {
    if cfg!(test) || volume == 0 {
        return;
    }
    #[cfg(target_arch = "wasm32")]
    {
        let [a, b] = notes(e);
        web::notify(a, b, volume);
    }
    #[cfg(not(target_arch = "wasm32"))]
    native::play(e, volume);
}
#[cfg(not(target_arch = "wasm32"))]
mod native {
    use super::{Event, notes};
    const RATE: usize = 48000;
    fn samples(e: Event, volume: u8) -> Vec<i16> {
        let [a, b] = notes(e);
        let note = |freq: f32, t: f32| {
            let gain = (t / 0.012).min((0.14 - t) / 0.128).clamp(0., 1.);
            gain * (std::f32::consts::TAU * t * freq).sin()
        };
        (0..RATE / 4)
            .map(|i| {
                let t = i as f32 / RATE as f32;
                ((note(a, t) + note(b, t - 0.088)) * volume as f32 * 52.) as i16
            })
            .collect()
    }
    pub(super) fn play(e: Event, volume: u8) {
        use std::sync::{
            OnceLock,
            mpsc::{SyncSender, sync_channel},
        };
        static CUES: OnceLock<SyncSender<(Event, u8)>> = OnceLock::new();
        let tx = CUES.get_or_init(|| {
            let (tx, rx) = sync_channel(2);
            std::thread::spawn(move || {
                for (e, v) in rx {
                    output(&samples(e, v));
                }
            });
            tx
        });
        let _ = tx.try_send((e, volume));
    }
    #[cfg(any(target_os = "linux", target_os = "windows", test))]
    fn wave(pcm: &[i16]) -> Vec<u8> {
        let size = pcm.len() as u32 * 2;
        let rate = RATE as u32;
        let mut v = b"RIFF".to_vec();
        v.extend((size + 36).to_le_bytes());
        v.extend(b"WAVEfmt \x10\0\0\0\x01\0\x01\0");
        v.extend(rate.to_le_bytes());
        v.extend((rate * 2).to_le_bytes());
        v.extend(b"\x02\0\x10\0data");
        v.extend(size.to_le_bytes());
        for sample in pcm {
            v.extend(sample.to_le_bytes())
        }
        v
    }
    #[cfg(target_os = "windows")]
    fn output(pcm: &[i16]) {
        #[link(name = "winmm")]
        unsafe extern "system" {
            fn PlaySoundW(sound: *const u16, module: usize, flags: u32) -> i32;
        }
        let data = wave(pcm);
        // SND_MEMORY | SND_NODEFAULT, synchronous on this worker, no path lookup.
        unsafe {
            PlaySoundW(data.as_ptr().cast(), 0, 6);
        }
    }
    #[cfg(target_os = "linux")]
    fn output(pcm: &[i16]) {
        use std::{
            io::Write,
            process::{Command, Stdio},
        };
        let data = wave(pcm);
        for player in ["/usr/bin/paplay", "/usr/bin/aplay"] {
            let Ok(mut child) = Command::new(player)
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
            else {
                continue;
            };
            if let Some(mut input) = child.stdin.take() {
                let _ = input.write_all(&data);
            }
            if child.wait().is_ok_and(|s| s.success()) {
                break;
            }
        }
    }
    #[cfg(target_os = "android")]
    fn output(pcm: &[i16]) {
        use std::ffi::c_void;
        type Ptr = *mut c_void;
        #[link(name = "aaudio")]
        unsafe extern "C" {
            fn AAudio_createStreamBuilder(builder: *mut Ptr) -> i32;
            fn AAudioStreamBuilder_setSampleRate(builder: Ptr, rate: i32);
            fn AAudioStreamBuilder_setChannelCount(builder: Ptr, count: i32);
            fn AAudioStreamBuilder_setFormat(builder: Ptr, format: i32);
            fn AAudioStreamBuilder_openStream(builder: Ptr, stream: *mut Ptr) -> i32;
            fn AAudioStreamBuilder_delete(builder: Ptr) -> i32;
            fn AAudioStream_requestStart(stream: Ptr) -> i32;
            fn AAudioStream_write(
                stream: Ptr,
                buffer: *const i16,
                frames: i32,
                timeout: i64,
            ) -> i32;
            fn AAudioStream_close(stream: Ptr) -> i32;
        }
        // API 26+. Owned stream, mono signed PCM. Keep alive to drain the final buffer.
        unsafe {
            let mut builder = std::ptr::null_mut();
            if AAudio_createStreamBuilder(&mut builder) != 0 {
                return;
            }
            AAudioStreamBuilder_setSampleRate(builder, RATE as i32);
            AAudioStreamBuilder_setChannelCount(builder, 1);
            AAudioStreamBuilder_setFormat(builder, 1);
            let mut stream = std::ptr::null_mut();
            let opened = AAudioStreamBuilder_openStream(builder, &mut stream);
            AAudioStreamBuilder_delete(builder);
            if opened != 0 {
                return;
            }
            if AAudioStream_requestStart(stream) == 0 {
                AAudioStream_write(stream, pcm.as_ptr(), pcm.len() as i32, 500_000_000);
                std::thread::sleep(std::time::Duration::from_millis(250));
            }
            AAudioStream_close(stream);
        }
    }
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    fn output(pcm: &[i16]) {
        use std::{
            ffi::c_void,
            ptr::{null, null_mut},
        };
        type Ptr = *mut c_void;
        #[repr(C)]
        struct Format {
            rate: f64,
            id: u32,
            flags: u32,
            packet: u32,
            frames: u32,
            frame: u32,
            channels: u32,
            bits: u32,
            reserved: u32,
        }
        #[repr(C)]
        struct Buffer {
            capacity: u32,
            data: Ptr,
            size: u32,
        }
        extern "C" fn complete(_: Ptr, _: Ptr, _: *mut Buffer) {}
        #[link(name = "AudioToolbox", kind = "framework")]
        unsafe extern "C" {
            fn AudioQueueNewOutput(
                f: *const Format,
                callback: extern "C" fn(Ptr, Ptr, *mut Buffer),
                user: Ptr,
                runloop: Ptr,
                mode: Ptr,
                flags: u32,
                q: *mut Ptr,
            ) -> i32;
            fn AudioQueueAllocateBuffer(q: Ptr, size: u32, buffer: *mut *mut Buffer) -> i32;
            fn AudioQueueEnqueueBuffer(
                q: Ptr,
                b: *mut Buffer,
                count: u32,
                desc: *const c_void,
            ) -> i32;
            fn AudioQueueStart(q: Ptr, t: *const c_void) -> i32;
            fn AudioQueueDispose(q: Ptr, immediate: u8) -> i32;
        }
        let fmt = Format {
            rate: RATE as f64,
            id: u32::from_be_bytes(*b"lpcm"),
            flags: 12,
            packet: 2,
            frames: 1,
            frame: 2,
            channels: 1,
            bits: 16,
            reserved: 0,
        };
        // AudioQueue owns the buffer until disposal. No callback accesses Rust state.
        unsafe {
            let mut q = null_mut();
            if AudioQueueNewOutput(
                &fmt,
                complete,
                null_mut(),
                null_mut(),
                null_mut(),
                0,
                &mut q,
            ) != 0
            {
                return;
            }
            let mut buf = null_mut();
            let len = std::mem::size_of_val(pcm) as u32;
            if AudioQueueAllocateBuffer(q, len, &mut buf) == 0 && (*buf).capacity >= len {
                std::ptr::copy_nonoverlapping(pcm.as_ptr(), (*buf).data.cast(), pcm.len());
                (*buf).size = len;
                if AudioQueueEnqueueBuffer(q, buf, 0, null()) == 0
                    && AudioQueueStart(q, null()) == 0
                {
                    std::thread::sleep(std::time::Duration::from_millis(350))
                }
            }
            AudioQueueDispose(q, 1);
        }
    }
    #[test]
    fn valid_pcm_envelope_and_distinct_notes() {
        let mut seen = std::collections::HashSet::new();
        for (e, _) in super::EVENTS {
            let pcm = samples(e, 100);
            assert_eq!(pcm.last(), Some(&0));
            assert!(pcm.iter().any(|v| *v > 1000));
            assert!(pcm.iter().all(|v| v.abs() < 11000));
            let data = wave(&pcm);
            assert_eq!(data.len(), 44 + RATE / 2);
            assert_eq!(&data[36..40], b"data");
            assert!(seen.insert(data));
            assert!(samples(e, 0).iter().all(|v| *v == 0));
        }
    }
}
#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;
    #[test]
    fn cooldown_is_independent_and_chat_mute_cancels_reminders() {
        let mut rt = app().headless_runtime((390., 840.), rune::Env::default());
        let s = &mut rt.state;
        assert_eq!(s.sounds.config.0[0].seconds, 10);
        assert_eq!(s.sounds.allow(Event::Error, 100), Some(55));
        assert_eq!(s.sounds.allow(Event::Error, 101), None);
        assert_eq!(s.sounds.allow(Event::Switch, 102), Some(55));
        assert_eq!(s.sounds.allow(Event::Error, 1100), Some(55));
        s.sound(0, Event::Question);
        assert!(s.sounds.armed);
        let generation = s.sounds.timer;
        s.toggle_mute();
        s.remind(generation);
        assert!(!s.sounds.armed);
        s.toggle_mute();
        assert!(s.sounds.armed);
        s.tweak(Event::Question, |t| t.seconds = 0);
        assert!(!s.sounds.armed);
        s.tweak(Event::Question, |t| t.seconds = 10);
        s.chats.push(Chat::default());
        s.sound(1, Event::Question);
        s.questions_done(0);
        assert!(s.sounds.armed);
        s.questions_done(1);
        assert!(!s.sounds.armed);
        s.tweak(Event::Question, |t| t.enabled = false);
        s.sound(1, Event::Question);
        assert!(!s.sounds.armed);
        s.sounds.open = true;
        let _ = view(s);
    }
}
