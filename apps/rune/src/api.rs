//! OpenAI-compatible endpoints. Credentials stay in the active process.
use super::*;
use rune::{SecretInput, secret_input};
use serde_json::Value;
const GO: &str = "https://opencode.ai/inference/go/openai/v1";
const CONSOLE: &str = "https://opencode.ai/inference/openai/v1";
pub(super) const CLINE: &str = "https://api.cline.bot/api/v1";
pub(super) const ANTHROPIC: &str = "https://api.anthropic.com/v1";
pub(super) const GEMINI: &str = "https://generativelanguage.googleapis.com/v1beta";
pub(super) const GITHUB: &str = "https://models.github.ai/inference";
const HF: &str = "https://router.huggingface.co/v1";
const ROUTER: &str = "https://openrouter.ai/api/v1";
const OPENAI: &str = "https://api.openai.com/v1";
const PRESETS: &[(&str, &str, &str)] = &[
    ("OpenCode Go", GO, "OpenCode Console key · Go subscription"),
    (
        "OpenCode Models",
        CONSOLE,
        "OpenCode Console key · paid usage",
    ),
    (
        "Cline / ClinePass",
        CLINE,
        "Cline API key · only cline-pass/ models use ClinePass. Other IDs use credits. Cline announced service through January 15, 2027.",
    ),
    (
        "OpenAI",
        OPENAI,
        "OpenAI API key · billed separately from ChatGPT",
    ),
    ("Google Gemini", GEMINI, "Google AI Studio API key"),
    (
        "Anthropic Claude",
        ANTHROPIC,
        "Anthropic API key · billed separately from Claude subscriptions",
    ),
    (
        "DeepSeek",
        "https://api.deepseek.com/v1",
        "DeepSeek API key",
    ),
    ("xAI Grok", "https://api.x.ai/v1", "xAI API key"),
    (
        "Moonshot Kimi",
        "https://api.moonshot.ai/v1",
        "Moonshot international API key",
    ),
    ("Mistral", "https://api.mistral.ai/v1", "Mistral API key"),
    ("Groq", "https://api.groq.com/openai/v1", "Groq API key"),
    (
        "GitHub Models",
        GITHUB,
        "GitHub token with Models read access",
    ),
    (
        "Hugging Face",
        HF,
        "Inference Providers access token · credits or metered billing",
    ),
    ("OpenRouter", ROUTER, "OpenRouter API key"),
    (
        "Ollama",
        "http://127.0.0.1:11434/v1",
        "Local Ollama on this device · leave the key blank",
    ),
    (
        "Custom",
        "http://127.0.0.1:8080/v1",
        "Enter the full OpenAI-compatible base URL first, then its own key.",
    ),
];
// Gemini exposes Chat Completions through its OpenAI layer. Catalog reads
// use the native model list so we can check supported generation methods.
pub(super) fn chat_base(base: &str) -> &str {
    match base.trim_end_matches('/') {
        GEMINI => "https://generativelanguage.googleapis.com/v1beta/openai",
        other => other,
    }
}
// https://opencode.ai/docs/console/api/models/ — discovery is outside /openai.
// Never follow catalog-supplied URLs or change the origin of a credential.
pub(super) fn catalog_base(base: &str) -> &str {
    match base.trim_end_matches('/') {
        GO => "https://opencode.ai/inference/go/v1",
        CONSOLE => "https://opencode.ai/inference/v1",
        GITHUB => "https://models.github.ai/catalog",
        other => other,
    }
}
// The Cline public catalog omits ClinePass. These are separately labelled
// documented IDs, not a statement about a user's access or remaining quota.
// https://docs.cline.bot/getting-started/clinepass
pub(super) const CLINE_PASS: &[&str] = &[
    "deepseek-v4.1-flash-1017",
    "deepseek-v4.1-flash",
    "deepseek-v4-pro",
    "glm-5.3-flash",
    "glm-5.3",
    "kimi-k3.1-pro",
    "kimi-k3",
    "muse-spark-1.3-contributor",
    "minimax-m3.1-flash",
    "minimax-m3",
    "mimo-v2.6-pro",
    "mimo-v2.6-flash",
    "qwen3.7-max",
    "qwen3.7-plus",
    "qwen3.8-max",
];
#[derive(Default)]
pub struct Editor {
    show_providers: bool,
    base: TextEdit,
    secret: SecretInput,
    bound: Option<(String, SecretInput)>,
    // Explicitly enabled additional routes, never serialized or synced.
    retained: std::collections::BTreeMap<String, (SecretInput, String)>,
    status: String,
}
impl Editor {
    pub fn new(url: &str, saved: bool) -> Self {
        Self {
            base: TextEdit::new(url),
            bound: saved.then(|| (url.to_owned(), SecretInput::default())),
            ..Default::default()
        }
    }
    pub fn saved(&self) -> Option<&str> {
        self.bound.as_ref().map(|(base, _)| base.as_str())
    }
    pub(super) fn retained(&self, base: &str) -> bool {
        self.retained.contains_key(base)
    }
    pub fn key(&self, base: &str) -> String {
        if let Some((secret, _)) = self.retained.get(base) {
            return secret.expose_secret(str::to_owned);
        }
        if let Some((addr, secret)) = &self.bound {
            return if addr == base {
                secret.expose_secret(str::to_owned)
            } else {
                String::new()
            };
        }
        #[cfg(not(target_arch = "wasm32"))]
        if let (Ok(key), Ok(url)) = (
            std::env::var("MYGENT_RUNE_API_KEY"),
            std::env::var("MYGENT_RUNE_BASE_URL"),
        ) && url.trim_end_matches('/') == base.trim_end_matches('/')
        {
            return key;
        }
        String::new()
    }
}
pub fn validate(base: &str) -> Result<(), String> {
    let u = url::Url::parse(base).map_err(|_| "Invalid API URL")?;
    if !u.username().is_empty()
        || u.password().is_some()
        || u.query().is_some()
        || u.fragment().is_some()
        || base.contains(['@', '\\'])
        || base.chars().any(|c| c.is_control() || c.is_whitespace())
        || !base.starts_with(&format!("{}://", u.scheme()))
        || u.host().is_none()
        || !(u.scheme() == "https"
            || u.scheme() == "http"
                && matches!(u.host_str(), Some("127.0.0.1" | "localhost" | "[::1]")))
    {
        return Err(
            "Use HTTPS or a loopback HTTP endpoint without credentials, query or fragment.".into(),
        );
    }
    Ok(())
}
impl State {
    fn edit_api_url(&mut self) -> &mut TextEdit {
        self.api.secret = SecretInput::default();
        &mut self.api.base
    }
    fn preset_api(&mut self, base: &str) {
        self.api.show_providers = false;
        *self.edit_api_url() = TextEdit::new(base);
        self.api.status = "Enter this provider’s own API key and apply to switch.".into();
    }
    fn retain_api(&mut self) {
        let base = self.endpoint.clone();
        if !matches!(self.provider, Provider::Api)
            || validate(&base).is_err()
            || self.api.saved() != Some(base.as_str())
        {
            return;
        }
        let key = self.api.key(&base);
        self.api.retained.insert(
            base,
            (SecretInput::new(key.as_str()), self.model.text.clone()),
        );
        self.api.base = TextEdit::default();
        self.api.secret = SecretInput::default();
        self.api.status = "Kept for this session. Enter another URL and its own key.".into();
    }
    fn select_api(&mut self, base: &str) {
        let Some((secret, model)) = self.api.retained.get(base) else {
            return;
        };
        let bound = secret.expose_secret(|key| SecretInput::new(key));
        self.model = TextEdit::new(model.clone());
        self.endpoint = base.to_owned();
        self.api.bound = Some((self.endpoint.clone(), bound));
        self.api.base = TextEdit::new(base);
        self.api.secret = SecretInput::default();
        self.catalog.reset();
        self.api.status = "Selected session endpoint".into();
        self.save()
    }
    fn apply_api(&mut self) {
        let base = self.api.base.text.trim().trim_end_matches('/').to_owned();
        if let Err(e) = validate(&base) {
            self.api.status = e;
            return;
        }
        if !self
            .api
            .secret
            .expose_secret(|s| s.bytes().all(|c| c.is_ascii_graphic()) && s.len() <= 8192)
        {
            self.api.status = "Invalid key. Check for spaces or line breaks.".into();
            return;
        }
        let key = std::mem::take(&mut self.api.secret);
        let has_key = key.expose_secret(|s| !s.is_empty());
        if let Some((stored, _)) = self.api.retained.get_mut(&base) {
            *stored = key.expose_secret(|k| SecretInput::new(k));
        }
        self.api.bound = Some((base.clone(), key));
        if base != self.endpoint {
            self.model = TextEdit::default()
        }
        self.endpoint = base;
        self.api.status = if has_key {
            "Session key set"
        } else {
            "Using endpoint without a key"
        }
        .to_owned();
        self.catalog.reset();
        self.save();
    }
}
pub fn panel(s: &State) -> El {
    let t = tok::theme(s.dark);
    let note = |v: String| text(v).wrap().color(t.text_secondary).font(type_::LABEL);
    let body = col().w_full().gap(6.);
    #[cfg(target_arch = "wasm32")]
    let body = body.child(button(
        "builtin-model",
        "On-device browser model",
        s.endpoint.is_empty(),
        s.dark,
        |s| {
            s.endpoint.clear();
            s.api = Editor {
                retained: std::mem::take(&mut s.api.retained),
                ..Default::default()
            };
            s.catalog.reset();
            s.model = TextEdit::new("Browser");
            s.save();
        },
    ));
    let mut body = body;
    body = body.child(button(
        "api-presets",
        "Direct providers · no CLI required",
        s.api.show_providers,
        s.dark,
        |s| s.api.show_providers ^= true,
    ));
    for (i, &(label, base, hint)) in PRESETS.iter().enumerate() {
        let selected = s.api.base.text.trim().trim_end_matches('/') == base;
        if !selected && !s.api.show_providers {
            continue;
        }
        body = body.child(button(
            &format!("api-preset-{i}"),
            label,
            selected,
            s.dark,
            move |s| s.preset_api(base),
        ));
        if selected {
            body = body.child(note(hint.into()));
            if cfg!(target_arch = "wasm32") && base == CLINE {
                body = body.child(note(
                    "Cline may block browser requests via CORS. Use native Mygent if blocked."
                        .into(),
                ));
            }
        }
    }
    if let Some(base) = s.api.saved()
        && !s.api.retained(base)
    {
        body = body.child(button(
            "keep-session-api",
            "Keep API for team & add another",
            false,
            s.dark,
            State::retain_api,
        ));
    }
    if !s.api.retained.is_empty() {
        body=body.child(note("Session APIs · pinned models remain available after switching. Removing a secondary connection affects future turns only.".into()));
        for (i, (base, (_, model))) in s.api.retained.iter().enumerate() {
            let url = base.clone();
            let forget = url.clone();
            let active = base == &s.endpoint;
            let disabled = s.chats[s.active]
                .excluded_accounts
                .contains(&State::account_key(base, Provider::Api, ""));
            body = body
                .child(note(format!(
                    "{base} · {model}{}",
                    if disabled {
                        " · disabled in this chat"
                    } else {
                        ""
                    }
                )))
                .child(
                    row()
                        .gap(6.)
                        .child(button(
                            &format!("api-select-{i}"),
                            if active { "Update model" } else { "Use" },
                            false,
                            s.dark,
                            move |s| {
                                if active {
                                    s.retain_api()
                                } else {
                                    s.select_api(&url)
                                }
                            },
                        ))
                        .child(button(
                            &format!("api-drop-{i}"),
                            if active {
                                "Keep only while active"
                            } else {
                                "Forget"
                            },
                            false,
                            s.dark,
                            move |s| {
                                s.api.retained.remove(&forget);
                                s.api.status = if s.endpoint == forget {
                                    "Key remains active until you switch."
                                } else {
                                    "Removed from session."
                                }
                                .into()
                            },
                        )),
                );
        }
    }
    body.child(note(if s.endpoint.is_empty(){"Browser LanguageModel".into()}else{format!("Active · {}",s.endpoint)}))
        .child(text_input(&s.api.base,type_::BODY).key("api-base").w_full().h(38.).single_line().color(t.text)
            .placeholder("https://…/v1",t.text_secondary).on_edit(State::edit_api_url))
        .child(secret_input(&s.api.secret,type_::BODY).key("api-secret").w_full().h(38.).color(t.text)
            .placeholder("API key · this session only",t.text_secondary).on_secret_edit(|s:&mut State|&mut s.api.secret))
        .child(note("Apply replaces the key. Leave blank for unauthenticated endpoints. Model requests send chat context to the active address.".into()))
        .child(button("apply-endpoint","Apply endpoint and key",false,s.dark,State::apply_api))
        .child(note(s.api.status.clone()))
}
pub fn ids(base: &str, data: &Value) -> Value {
    let base = base.trim_end_matches('/');
    let values = match base {
        GITHUB if data.is_array() => data,
        GEMINI => &data["models"],
        _ => &data["data"],
    };
    let rows: Vec<_> = values
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|m| {
            if base == GEMINI {
                let can_generate = m["supportedGenerationMethods"]
                    .as_array()?
                    .iter()
                    .any(|v| v == "generateContent");
                let id = m["name"].as_str()?.strip_prefix("models/")?;
                return (can_generate && !id.contains("image") && !id.contains("tts"))
                    .then_some(id);
            }
            let id = m["id"].as_str()?;
            match base {
                GITHUB | ROUTER | HF => {
                    let outputs = m["supported_output_modalities"]
                        .as_array()
                        .or_else(|| m["architecture"]["output_modalities"].as_array());
                    if outputs.is_some_and(|mods| !mods.iter().any(|v| v == "text"))
                        || (base == HF
                            && m["providers"]
                                .as_array()
                                .is_some_and(|list| !list.iter().any(|v| v["status"] == "live")))
                    {
                        return None;
                    }
                }
                OPENAI
                    if id.starts_with("o1-pro")
                        || id.starts_with("o3-pro")
                        || id.split('-').any(|word| {
                            matches!(
                                word,
                                "audio"
                                    | "tts"
                                    | "realtime"
                                    | "embedding"
                                    | "whisper"
                                    | "image"
                                    | "transcribe"
                                    | "moderation"
                                    | "codex"
                                    | "sora"
                                    | "dall"
                                    | "search"
                            )
                        }) =>
                {
                    return None;
                }
                GO | CONSOLE => {
                    // Only use explicitly advertised Chat Completions models.
                    let endpoint = m["api"]["chat-completions"]["base_url"].as_str()?;
                    if m["type"] != "chat" || endpoint.trim_end_matches('/') != base {
                        return None;
                    }
                    // Console free-tier requests from third-party clients return 403.
                    if base == CONSOLE
                        && (id.ends_with("-free")
                            || id == "big-pickle"
                            || m["cost"]["text"]["input"]["price"].as_f64() == Some(0.0)
                                && m["cost"]["text"]["output"]["price"].as_f64() == Some(0.0))
                    {
                        return None;
                    }
                }
                CLINE
                    if id.ends_with(":batch")
                        || id.starts_with("cline-pass/")
                        || id.split(['/', '-', ':']).any(|s| {
                            matches!(
                                s,
                                "image" | "embedding" | "embeddings" | "transcribe" | "tts"
                            )
                        }) =>
                {
                    return None;
                }
                _ => {}
            }
            Some(id)
        })
        .collect();
    serde_json::json!({"models":rows})
}

#[cfg(target_arch = "wasm32")]
mod web {
    use super::*;
    use wasm_bindgen::prelude::*;
    #[wasm_bindgen(inline_js = r#"
export async function providerRequest(base,key,body){
 const url=new URL(base+(body?'/chat/completions':'/models'))
 if(url.username||url.password||url.hash||url.search||!(url.protocol==='https:'||url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname))) throw Error()
 const headers={Accept:'application/json'}
 if(base==='https://api.anthropic.com/v1'){
   headers['anthropic-dangerous-direct-browser-access']='true'
   headers['anthropic-version']='2023-06-01'
 }
 if(key){
   if(!body&&base==='https://generativelanguage.googleapis.com/v1beta')headers['x-goog-api-key']=key
   else if(!body&&base==='https://api.anthropic.com/v1')headers['x-api-key']=key
   else headers.Authorization='Bearer '+key
 }
 if(body)headers['Content-Type']='application/json'
 if(body&&base==='https://api.cline.bot/api/v1')headers['X-Response-Format']='openai'
 const result=await fetch(url,{headers,method:body?'POST':'GET',body:body||undefined,signal:AbortSignal.timeout(body?120000:35000),credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',redirect:'error'})
 if([400,403,429].includes(result.status)&&result.body){
   const reader=result.body.getReader(), decoder=new TextDecoder()
   let raw='',size=0,paid=false
   const timer=setTimeout(()=>reader.cancel().catch(()=>{}),2000)
   try{
     for(;;){
       const {done,value}=await reader.read()
       if(done)break
       if((size+=value.length)>16384)break
       raw+=decoder.decode(value,{stream:true})
     }
     if(size<=16384){
       const {error}=JSON.parse(raw+decoder.decode())
       paid=[error?.code,error?.type].some(c=>['insufficient_quota','insufficient_balance','insufficient_credits','billing_hard_limit_reached','credit_balance_exhausted'].includes(c))
     }
   }catch{}finally{clearTimeout(timer);reader.cancel().catch(()=>{});reader.releaseLock()}
   if(paid)throw 402
 }
 if(result.status===429 && /^\d+$/.test(result.headers.get('Retry-After')||''))throw 'retry '+result.headers.get('Retry-After')
 if([402,429,502,503].includes(result.status))throw result.status
 if(!result.ok||!result.body)throw Error()
 const reader=result.body.getReader(),dec=new TextDecoder()
 let size=0,out=''
 while(true){
   const {done,value}=await reader.read()
   if(done)break
   if((size+=value.byteLength)>4194304){await reader.cancel();throw Error()}
   out+=dec.decode(value,{stream:true})
 }
 return out+dec.decode()
}
"#)]
    extern "C" {
        #[wasm_bindgen(catch,js_name=providerRequest)]
        async fn raw(base: &str, key: &str, body: &str) -> Result<String, JsValue>;
    }
    pub async fn request(base: &str, key: &str, body: &str) -> Result<Value, String> {
        validate(base)?;
        let target = if body.is_empty() {
            catalog_base(base)
        } else {
            chat_base(base)
        };
        let data = raw(target, key, body).await.map_err(|err| {
            if let Some(s) = err.as_string()
                && let Some(secs) = s.strip_prefix("retry ").and_then(|n| n.parse::<u64>().ok())
            {
                return format!("Provider returned HTTP 429 retry {secs}");
            }
            match err.as_f64() {
                Some(402.) => "Provider returned HTTP 402",
                Some(429.) => "Provider returned HTTP 429",
                Some(502.) => "Provider returned HTTP 502",
                Some(503.) => "Provider returned HTTP 503",
                _ => "API request failed. Check the endpoint, key and browser CORS policy.",
            }
            .to_string()
        })?;
        serde_json::from_str(&data).map_err(|_| "Invalid provider JSON.".into())
    }
    pub async fn reply(
        base: &str,
        key: &str,
        model: &str,
        messages: &[Message],
    ) -> Result<usage::Reply, String> {
        let body =
            serde_json::json!({"model":model,"stream":false,"messages":messages}).to_string();
        let data = request(base, key, &body).await?;
        super::super::parse_reply(data, model, messages)
    }
}
#[cfg(target_arch = "wasm32")]
pub use web::*;

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;
    #[test]
    fn registry_and_direct_catalog_contracts() {
        let registry = include_str!("../../web/providers.js");
        for line in registry
            .lines()
            .filter(|l| l.trim_start().starts_with("['"))
        {
            let Some(base) = line.split('\'').nth(5) else {
                continue;
            };
            if base.starts_with("http") {
                assert!(
                    PRESETS.iter().any(|&(_, url, _)| url == base),
                    "missing {base}"
                );
            }
        }
        for &(_, base, _) in PRESETS {
            validate(base).unwrap();
            assert_eq!(
                url::Url::parse(chat_base(base)).unwrap().origin(),
                url::Url::parse(base).unwrap().origin()
            );
        }
        assert_eq!(
            chat_base(GEMINI),
            "https://generativelanguage.googleapis.com/v1beta/openai"
        );
        assert_eq!(catalog_base(GITHUB), "https://models.github.ai/catalog");
        let rows = |base, data| ids(base, &data)["models"].clone();
        assert_eq!(
            rows(
                GEMINI,
                serde_json::json!({"models":[
                    {"name":"models/gemini-hello","supportedGenerationMethods":["generateContent"]},
                    {"name":"models/text-embed","supportedGenerationMethods":["embedContent"]},
                    {"name":"models/gemini-image","supportedGenerationMethods":["generateContent"]}
                ]})
            ),
            serde_json::json!(["gemini-hello"])
        );
        assert_eq!(
            rows(
                GITHUB,
                serde_json::json!([
                    {"id":"a/text","supported_output_modalities":["text"]},
                    {"id":"a/no","supported_output_modalities":["image"]}
                ])
            ),
            serde_json::json!(["a/text"])
        );
        let items = serde_json::json!({"data":[
            {"id":"a/chat","providers":[{"status":"live"}]},
            {"id":"a/cold","providers":[{"status":"staging"}]},
            {"id":"a/draw","architecture":{"output_modalities":["image"]}}
        ]});
        assert_eq!(rows(HF, items.clone()), serde_json::json!(["a/chat"]));
        assert_eq!(rows(ROUTER, items), serde_json::json!(["a/chat", "a/cold"]));
    }
    #[test]
    fn direct_providers_are_origin_bound_and_filter_non_chat_models() {
        let mut rt = app().headless_runtime((390., 800.), rune::Env::default());
        let s = &mut rt.state;
        s.provider = Provider::Api;
        for &(label, base, _) in PRESETS {
            s.api.secret = SecretInput::new("do-not-copy");
            s.preset_api(base);
            assert_eq!(s.api.base.text, base);
            assert!(s.api.secret.expose_secret(str::is_empty));
            assert_eq!(
                url::Url::parse(catalog_base(base)).unwrap().origin(),
                url::Url::parse(base).unwrap().origin()
            );
            s.api.secret = SecretInput::new(label.split_whitespace().last().unwrap());
            s.apply_api();
            assert_eq!(s.endpoint, base);
            for &(_, other, _) in PRESETS {
                if other != base {
                    assert!(s.api.key(other).is_empty())
                }
            }
        }
        s.api.secret = SecretInput::new("another");
        s.edit_api_url();
        assert!(s.api.secret.expose_secret(str::is_empty));
        assert_eq!(catalog_base(GO), "https://opencode.ai/inference/go/v1");
        assert_eq!(catalog_base(CONSOLE), "https://opencode.ai/inference/v1");
        assert_eq!(catalog_base(CLINE), CLINE);
        let custom = "https://proxy.example/inference/go/openai/v1";
        assert_eq!(catalog_base(custom), custom);
        let data = serde_json::json!({"data":[
            {"id":"one","type":"chat","api":{"chat-completions":{"base_url":GO}}},
            {"id":"two","type":"chat","api":{"chat-completions":{"base_url":CONSOLE}}},
            {"id":"tier-free","type":"chat","api":{"chat-completions":{"base_url":CONSOLE}}},
            {"id":"zero","type":"chat","api":{"chat-completions":{"base_url":CONSOLE}},
             "cost":{"text":{"input":{"price":0},"output":{"price":0}}}},
            {"id":"misc","type":"embedding","api":{"chat-completions":{"base_url":GO}}},
            {"id":"bad","type":"chat","api":{"chat-completions":{"base_url":custom}}},
            {"id":"responses","type":"chat","api":{"responses":{"base_url":GO}}}
        ]});
        assert_eq!(ids(GO, &data)["models"], serde_json::json!(["one"]));
        assert_eq!(ids(CONSOLE, &data)["models"], serde_json::json!(["two"]));
        let data = serde_json::json!({"data":[{"id":"org/chat"},{"id":"org/chat:batch"},
            {"id":"org/flash-image"},{"id":"cline-pass/a"}]});
        assert_eq!(ids(CLINE, &data)["models"], serde_json::json!(["org/chat"]));
        assert_eq!(ids(custom, &data)["models"].as_array().unwrap().len(), 4);
    }
    #[test]
    fn team_api_credentials_are_scoped_to_endpoint_and_session() {
        let mut rt = app().headless_runtime((430., 760.), rune::Env::default());
        let s = &mut rt.state;
        s.provider = Provider::Api;
        let a = "https://one.test/v1";
        let b = "https://two.test/v1";
        for (url, key) in [(a, "first-test-secret"), (b, "second-test-secret")] {
            s.api.base = TextEdit::new(url);
            s.api.secret = SecretInput::new(key);
            s.apply_api();
            s.model = TextEdit::new("shared-model");
            s.pin_model();
            s.retain_api();
        }
        let roster = s.roster(0);
        assert_eq!(roster.route(0).api_key, "first-test-secret");
        assert_eq!(roster.route(1).api_key, "second-test-secret");
        assert!(
            !serde_json::to_string(&s.store.restore())
                .unwrap()
                .contains("-test-secret")
        );
        let mut prompt = String::new();
        super::super::team::add_roster(&mut prompt, Provider::Api, &roster);
        assert!(!prompt.contains("-test-secret") && !prompt.contains(".test/v1"));
        s.promote_pin(1);
        assert_eq!(s.roster(0).route(0).base, b);
        s.chats[0].pending = true;
        s.promote_pin(1);
        assert_eq!(s.roster(0).route(0).base, b);
        s.chats[0].pending = false;
        s.toggle_account();
        assert_eq!(s.roster(0).route(0).base, a);
        s.select_api(a);
        assert_eq!(s.api.key(a), "first-test-secret");
        assert_eq!(s.model.text, "shared-model");
        s.api.retained.remove(a);
        s.select_api(b);
        assert_eq!(s.api.key(a), "");
        assert_eq!(s.api.key(b), "second-test-secret");
        assert_eq!(roster.route(0).api_key, "first-test-secret");
    }

    #[test]
    fn addresses_and_key_binding() {
        for url in [
            "https://example.org/v1",
            "http://127.0.0.1:123/v1",
            "http://[::1]:5000",
        ] {
            assert!(validate(url).is_ok())
        }
        for url in [
            "http://example.org",
            "https://u:p@site.test",
            "https://localhost?secret",
            "https://example.org/#key",
            "https://a.test\\@b.test",
            "file:///a",
        ] {
            assert!(validate(url).is_err())
        }
        let mut rt = app().headless_runtime((430., 760.), rune::Env::default());
        let s = &mut rt.state;
        let url = "https://example.org/v1";
        s.api.base = TextEdit::new(url);
        s.api.secret = SecretInput::new("testing-session-token");
        s.apply_api();
        assert_eq!(s.api.key(url), "testing-session-token");
        assert_eq!(s.api.key("https://example.org/v2"), "");
        assert_eq!(s.api.key("https://other.test"), "");
        let restored = s.store.restore();
        assert_eq!(restored.api_base.as_deref(), Some(url));
        assert!(
            !serde_json::to_string(&restored)
                .unwrap()
                .contains("testing-session-token")
        );
        s.api.base = TextEdit::new("https://other.test");
        s.apply_api();
        assert_eq!(s.api.key("https://other.test"), "");
        assert_eq!(s.api.key(url), "");
    }
}
