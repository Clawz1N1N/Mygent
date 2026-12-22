//! Bounded WebDAV transport. Content must be encrypted before upload.
use super::*;

pub(super) struct Reply {
    pub status: u16,
    pub etag: String,
    pub body: Vec<u8>,
}
#[cfg(not(target_arch = "wasm32"))]
pub(super) fn random<const N: usize>() -> Result<[u8; N]> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|_| "No system randomness")?;
    Ok(bytes)
}

#[cfg(not(target_arch = "wasm32"))]
pub(super) async fn crypt(
    pass: &str,
    name: &str,
    mut data: Vec<u8>,
    seal: bool,
) -> Result<Vec<u8>> {
    use aws_lc_rs::{
        aead::{AES_256_GCM, Aad, LessSafeKey, Nonce, UnboundKey},
        pbkdf2,
    };
    let (salt, iv) = if seal {
        (random::<16>()?, random::<12>()?)
    } else {
        if data.len() < 48 || &data[..4] != b"MGB1" {
            return Err(OPEN.into());
        }
        let meta = data.drain(..32).collect::<Vec<_>>();
        (
            meta[4..20].try_into().unwrap(),
            meta[20..32].try_into().unwrap(),
        )
    };
    let mut key = [0u8; 32];
    pbkdf2::derive(
        pbkdf2::PBKDF2_HMAC_SHA256,
        600000.try_into().unwrap(),
        &salt,
        pass.as_bytes(),
        &mut key,
    );
    let cipher = LessSafeKey::new(UnboundKey::new(&AES_256_GCM, &key).map_err(|_| OPEN)?);
    key.fill(0);
    let nonce = Nonce::assume_unique_for_key(iv);
    let aad = Aad::from(format!("mygent-rune-cloud-v1/{name}").into_bytes());
    if seal {
        cipher
            .seal_in_place_append_tag(nonce, aad, &mut data)
            .map_err(|_| OPEN)?;
        Ok([b"MGB1".as_slice(), &salt, &iv, &data].concat())
    } else {
        Ok(cipher
            .open_in_place(nonce, aad, &mut data)
            .map_err(|_| OPEN)?
            .to_vec())
    }
}

#[cfg(not(target_arch = "wasm32"))]
pub(super) async fn request(
    url: &str,
    token: &str,
    method: &str,
    guard: &str,
    data: &[u8],
) -> Result<Reply> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .max_redirects(0)
        .allow_non_standard_methods(method == "MKCOL")
        .http_status_as_error(false)
        .timeout_global(Some(std::time::Duration::from_secs(45)))
        .build()
        .into();
    let mut req = ureq::http::Request::builder()
        .method(method)
        .uri(url)
        .header("Cache-Control", "no-store");
    if !token.is_empty() {
        req = req.header("Authorization", format!("Bearer {token}"))
    }
    if !guard.is_empty() {
        req = req.header(
            if guard == "*" {
                "If-None-Match"
            } else {
                "If-Match"
            },
            guard,
        )
    }
    if method == "PUT" {
        req = req.header("Content-Type", "application/octet-stream")
    }
    let mut res = if method == "PUT" {
        agent.run(req.body(data).map_err(|_| NETWORK)?)
    } else {
        agent.run(req.body(()).map_err(|_| NETWORK)?)
    }
    .map_err(|_| NETWORK)?;
    let status = res.status().as_u16();
    let etag = res
        .headers()
        .get("ETag")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_owned();
    let body = if method == "GET" && status == 200 {
        res.body_mut()
            .with_config()
            .limit(MAX as u64)
            .read_to_vec()
            .map_err(|_| "Backup read failed or too large.")?
    } else {
        vec![]
    };
    Ok(Reply { status, etag, body })
}

#[cfg(target_arch = "wasm32")]
mod web {
    use super::*;
    use base64::{Engine, engine::general_purpose::STANDARD};
    use wasm_bindgen::prelude::*;
    #[wasm_bindgen(inline_js = r#"
export function cloudRandom(n){return crypto.getRandomValues(new Uint8Array(n))}
export async function cloudCrypt(pass,name,data,seal){
 const bytes=data.slice(),enc=new TextEncoder()
 if(!seal&&(bytes.length<48||new TextDecoder().decode(bytes.slice(0,4))!=='MGB1'))throw Error()
 const salt=seal?cloudRandom(16):bytes.slice(4,20),iv=seal?cloudRandom(12):bytes.slice(20,32)
 const material=await crypto.subtle.importKey('raw',enc.encode(pass),'PBKDF2',false,['deriveKey'])
 const key=await crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:600000},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])
 const alg={name:'AES-GCM',iv,additionalData:enc.encode('mygent-rune-cloud-v1/'+name)}
 if(!seal)return new Uint8Array(await crypto.subtle.decrypt(alg,key,bytes.slice(32)))
 const body=new Uint8Array(await crypto.subtle.encrypt(alg,key,bytes))
 const out=new Uint8Array(32+body.length)
 out.set(enc.encode('MGB1'));out.set(salt,4);out.set(iv,20);out.set(body,32)
 return out
}
export async function cloudRequest(url,token,method,guard,data,max){
 const headers={}
 if(token)headers.Authorization='Bearer '+token
 if(guard)headers[guard==='*'?'If-None-Match':'If-Match']=guard
 if(method==='PUT')headers['Content-Type']='application/octet-stream'
 const res=await fetch(url,{method,headers,body:method==='PUT'?data.slice():undefined,credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',redirect:'error',signal:AbortSignal.timeout(45000)})
 const out=[res.status,res.headers.get('ETag')||'','']
 if(res.status===200&&method==='GET'){
   const r=res.body.getReader(),parts=[]
   let total=0
   for(;;){
     const{done,value}=await r.read()
     if(done)break
     if((total+=value.length)>max){r.cancel();throw Error()}
     for(let i=0;i<value.length;i+=16384)parts.push(String.fromCharCode(...value.subarray(i,i+16384)))
   }
   out[2]=btoa(parts.join(''))
 }else await res.body?.cancel()
 return JSON.stringify(out)
}
"#)]
    extern "C" {
        #[wasm_bindgen(catch,js_name=cloudRandom)]
        fn rand(n: usize) -> std::result::Result<Vec<u8>, JsValue>;
        #[wasm_bindgen(catch,js_name=cloudCrypt)]
        async fn cipher(
            pass: &str,
            name: &str,
            data: &[u8],
            seal: bool,
        ) -> std::result::Result<Vec<u8>, JsValue>;
        #[wasm_bindgen(catch,js_name=cloudRequest)]
        async fn fetch(
            url: &str,
            token: &str,
            method: &str,
            guard: &str,
            data: &[u8],
            max: usize,
        ) -> std::result::Result<String, JsValue>;
    }
    pub(crate) fn random<const N: usize>() -> Result<[u8; N]> {
        rand(N)
            .ok()
            .and_then(|v| v.try_into().ok())
            .ok_or_else(|| "No system randomness".into())
    }
    pub(crate) async fn crypt(
        pass: &str,
        name: &str,
        data: Vec<u8>,
        seal: bool,
    ) -> Result<Vec<u8>> {
        cipher(pass, name, &data, seal)
            .await
            .map_err(|_| OPEN.into())
    }
    pub(crate) async fn request(
        url: &str,
        token: &str,
        method: &str,
        guard: &str,
        data: &[u8],
    ) -> Result<Reply> {
        let raw = fetch(url, token, method, guard, data, MAX)
            .await
            .map_err(|_| NETWORK)?;
        let (status, etag, b): (u16, String, String) =
            serde_json::from_str(&raw).map_err(|_| NETWORK)?;
        Ok(Reply {
            status,
            etag,
            body: STANDARD.decode(b).map_err(|_| NETWORK)?,
        })
    }
}
#[cfg(target_arch = "wasm32")]
pub(super) use web::{crypt, random, request};
