//! OpenAI-compatible endpoints. Credentials stay in the active process.
use super::*;
use rune::{SecretInput, secret_input};
use serde_json::Value;
#[derive(Default)]
pub struct Editor {
    base: TextEdit,
    secret: SecretInput,
    bound: Option<(String, SecretInput)>,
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
    pub fn key(&self, base: &str) -> String {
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
            s.api = Editor::default();
            s.catalog.reset();
            s.model = TextEdit::new("Browser");
            s.save();
        },
    ));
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
 if(result.status===402||result.status===429)throw result.status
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
        let data = raw(base, key, body)
            .await
            .map_err(|err| match err.as_f64() {
                Some(402.) => "Provider returned HTTP 402",
                Some(429.) => "Provider returned HTTP 429",
                _ => "API request failed. Check the endpoint, key and browser CORS policy.",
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
