//! OpenAI-compatible endpoints. Credentials stay in the active process.
use super::*;
use rune::{SecretInput, secret_input};
use serde_json::Value;
#[derive(Default)]
pub struct Editor {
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
            .placeholder("https://…/v1",t.text_secondary).on_edit(|s:&mut State|&mut s.api.base))
        .child(secret_input(&s.api.secret,type_::BODY).key("api-secret").w_full().h(38.).color(t.text)
            .placeholder("API key · this session only",t.text_secondary).on_secret_edit(|s:&mut State|&mut s.api.secret))
        .child(note("Apply replaces the key. Leave blank for unauthenticated endpoints. Model requests send chat context to the active address.".into()))
        .child(button("apply-endpoint","Apply endpoint and key",false,s.dark,State::apply_api))
        .child(note(s.api.status.clone()))
}
pub fn ids(data: &Value) -> Value {
    let rows: Vec<_> = data["data"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|m| m["id"].as_str())
        .take(500)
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
 if(key)headers.Authorization='Bearer '+key
 if(body)headers['Content-Type']='application/json'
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
        let data = raw(base, key, body).await.map_err(|err| {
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
