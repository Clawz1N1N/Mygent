//! Shared Mygent/ checkpoints. Only the index (provider metadata) is read at startup.
use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value as V, json};
use transport::Reply;
const FORMAT: &str = "mygent-checkpoint-v1";
const DRIVE: &str = "https://www.googleapis.com/drive/v3/files";
const GRAPH: &str = "https://graph.microsoft.com/v1.0/me/drive";
const DB: &str = "https://api.dropboxapi.com/2/files";
const MIME: &str = "application/vnd.google-apps.folder";
const BAD: &str = "Invalid cloud metadata.";
const CHANGED: &str = "Remote copy changed. Check and review it before writing.";
const JSON: (&str, &str) = ("Content-Type", "application/json");

fn now() -> u64 {
    #[cfg(target_arch = "wasm32")]
    {
        transport::cloud_clock() as u64
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64
    }
}
fn key(s: &str) -> bool {
    s.len() == 32
        && s.bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}
fn name(id: &str) -> Result<String> {
    if !key(id) {
        return Err(BAD.into());
    }
    Ok(if id == SETTINGS {
        "settings.json".into()
    } else {
        format!("chat-{id}.json")
    })
}
fn drive_id(s: &str) -> Result<&str> {
    if s.is_empty()
        || s.len() > 256
        || !s
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
    {
        Err(BAD.into())
    } else {
        Ok(s)
    }
}
fn value(data: &V, k: &str) -> Result<String> {
    data[k]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .ok_or(BAD.into())
}
fn parse(res: &Reply) -> Result<V> {
    if res.body.len() > 2 * 1024 * 1024 {
        return Err(BAD.into());
    }
    serde_json::from_slice(&res.body).map_err(|_| BAD.into())
}
fn ok(r: Reply) -> Result<Reply> {
    match r.status {
        200..=299 => Ok(r),
        409 | 412 => Err(CHANGED.into()),
        507 => Err("Storage is full.".into()),
        _ => Err(format!("Storage returned HTTP {}.", r.status)),
    }
}
async fn call(a: &Access, m: &str, u: &str, h: &[(&str, &str)], b: &[u8]) -> Result<Reply> {
    // One cloud worker per panel. Wait off the UI thread. Never replay
    // an ambiguous upload or create after a timeout or server failure.
    for attempt in 0..=2 {
        let r = transport::http(u, &a.token, m, h, b).await?;
        if r.status != 429 && !(r.status >= 400 && r.retry > 0) {
            return Ok(r);
        }
        let delay = if r.retry > 0 { r.retry } else { 5 << attempt };
        if attempt == 2 || delay > 60 || (r.status != 429 && !matches!(m, "GET" | "PROPFIND")) {
            return Err(format!("Storage throttled. Retry after {delay} s."));
        }
        #[cfg(target_arch = "wasm32")]
        transport::cloud_pause(delay as u32).await;
        #[cfg(not(target_arch = "wasm32"))]
        std::thread::sleep(std::time::Duration::from_secs(delay));
    }
    unreachable!()
}
async fn get(a: &Access, u: &str) -> Result<V> {
    parse(&ok(call(a, "GET", u, &[], &[]).await?)?)
}
async fn post(a: &Access, u: &str, data: V) -> Result<Reply> {
    call(a, "POST", u, &[JSON], data.to_string().as_bytes()).await
}
fn bytes(v: &V) -> Option<u64> {
    v.as_u64().or_else(|| v.as_str()?.parse().ok())
}
fn free(kind: &str, v: &V) -> Option<u64> {
    match kind {
        "google" => {
            let q = &v["storageQuota"];
            Some(bytes(&q["limit"])?.saturating_sub(bytes(&q["usage"])?))
        }
        "onedrive" => bytes(&v["quota"]["remaining"]),
        "dropbox" => {
            let q = &v["allocation"];
            Some(
                bytes(&q["allocated"])?.saturating_sub(bytes(if q[".tag"] == "team" {
                    &q["used"]
                } else {
                    &v["used"]
                })?),
            )
        }
        _ => None,
    }
}
async fn quota(a: &Access, dav: Option<u64>) -> Result<Option<u64>> {
    let r = match a.base.as_str() {
        "google" => {
            call(
                a,
                "GET",
                "https://www.googleapis.com/drive/v3/about?fields=storageQuota",
                &[],
                &[],
            )
            .await?
        }
        "onedrive" => call(a, "GET", &format!("{GRAPH}?$select=quota"), &[], &[]).await?,
        "dropbox" => {
            post(
                a,
                "https://api.dropboxapi.com/2/users/get_space_usage",
                V::Null,
            )
            .await?
        }
        _ => return Ok(dav),
    };
    if matches!(r.status, 403 | 404 | 405 | 501) {
        return Ok(None);
    }
    Ok(free(&a.base, &parse(&ok(r)?)?))
}
#[derive(Default)]
struct Folder {
    index: Index,
    parent: String,
    space: Option<u64>,
}
impl Folder {
    fn add(&mut self, n: &str, file: &str, rev: &str) -> Result<()> {
        let id = if n == "settings.json" {
            SETTINGS
        } else {
            let Some(id) = n
                .strip_prefix("chat-")
                .and_then(|v| v.strip_suffix(".json"))
                .filter(|id| key(id) && *id != SETTINGS)
            else {
                return Ok(());
            };
            id
        };
        if self.index.contains_key(id)
            || self.index.len() >= 5000
            || rev.len() > 512
            || rev.chars().any(char::is_control)
        {
            return Err(BAD.into());
        }
        self.index.insert(
            id.into(),
            Entry {
                file: format!("{id}/{file}"),
                digest: rev.into(),
                project: "Encrypted".into(),
                title: format!("Chat {}", &id[..8]),
                turns: 0,
                pending: false,
            },
        );
        Ok(())
    }
    fn dav(&mut self, xml: &[u8], root: &str) -> Result<()> {
        if xml.len() > 2097152 {
            return Err(BAD.into());
        }
        let s = std::str::from_utf8(xml).map_err(|_| BAD)?;
        let d = roxmltree::Document::parse(s).map_err(|_| BAD)?;
        if !d.root_element().has_tag_name(("DAV:", "multistatus")) {
            return Err(BAD.into());
        }
        let base = url::Url::parse(root).map_err(|_| BAD)?;
        for el in d
            .root_element()
            .children()
            .filter(|e| e.has_tag_name(("DAV:", "response")))
        {
            let field = |k: &str| {
                el.descendants()
                    .find(|e| e.has_tag_name(("DAV:", k)))
                    .and_then(|e| e.text())
                    .unwrap_or("")
            };
            let u = base.join(field("href")).map_err(|_| BAD)?;
            if u == base {
                self.space = field("quota-available-bytes").trim().parse().ok()
            } else if let Some(n) = u.as_str().strip_prefix(base.as_str()) {
                self.add(n, "", field("getetag"))?
            }
        }
        Ok(())
    }
}
async fn google_list(a: &Access, q: &str) -> Result<Vec<V>> {
    let mut page = String::new();
    let mut out = vec![];
    for _ in 0..10 {
        let mut u = url::Url::parse(DRIVE).unwrap();
        u.query_pairs_mut()
            .append_pair("q", &format!("{q} and trashed = false"))
            .append_pair("fields", "nextPageToken,files(id,name,version)")
            .append_pair("pageSize", "1000");
        if !page.is_empty() {
            u.query_pairs_mut().append_pair("pageToken", &page);
        }
        let v = get(a, u.as_str()).await?;
        out.extend_from_slice(v["files"].as_array().ok_or(BAD)?);
        let Some(p) = v["nextPageToken"].as_str() else {
            return Ok(out);
        };
        page = p.to_string();
    }
    Err(BAD.into())
}
async fn list(a: &Access) -> Result<Folder> {
    let mut d = Folder::default();
    match a.base.as_str() {
        "google" => {
            let items = google_list(
                a,
                &format!("'root' in parents and name = 'Mygent' and mimeType = '{MIME}'"),
            )
            .await?;
            d.parent = match items.as_slice() {
                [] => value(
                    &parse(&ok(post(
                        a,
                        DRIVE,
                        json!({"name":"Mygent","mimeType":MIME}),
                    )
                    .await?)?)?,
                    "id",
                )?,
                [v] => value(v, "id")?,
                _ => return Err("Duplicate Mygent folders on Drive.".into()),
            };
            for f in google_list(a, &format!("'{}' in parents", drive_id(&d.parent)?)).await? {
                d.add(
                    &value(&f, "name")?,
                    drive_id(&value(&f, "id")?)?,
                    f["version"].as_str().unwrap_or(""),
                )?
            }
        }
        "onedrive" => {
            let mut u = format!("{GRAPH}/root:/Mygent:/children?$select=name,eTag&$top=500");
            for n in 0..=30 {
                if n == 30 || !u.starts_with(&format!("{GRAPH}/")) {
                    return Err(BAD.into());
                }
                let r = call(a, "GET", &u, &[], &[]).await?;
                if n == 0 && r.status == 404 {
                    ok(post(a,&format!("{GRAPH}/root/children"),json!({"name":"Mygent","folder":{},"@microsoft.graph.conflictBehavior":"fail"})).await?)?;
                    break;
                }
                let v = parse(&ok(r)?)?;
                for f in v["value"].as_array().ok_or(BAD)? {
                    d.add(&value(f, "name")?, "", f["eTag"].as_str().unwrap_or(""))?
                }
                let Some(next) = v["@odata.nextLink"].as_str() else {
                    break;
                };
                u = next.into()
            }
        }
        "dropbox" => {
            let mut r = post(a, &format!("{DB}/list_folder"), json!({"path":"/Mygent"})).await?;
            if r.status == 409 {
                ok(post(
                    a,
                    &format!("{DB}/create_folder_v2"),
                    json!({"path":"/Mygent"}),
                )
                .await?)?;
                r = post(a, &format!("{DB}/list_folder"), json!({"path":"/Mygent"})).await?;
            }
            for n in 0..=30 {
                if n == 30 {
                    return Err(BAD.into());
                }
                let v = parse(&ok(r)?)?;
                for f in v["entries"].as_array().ok_or(BAD)? {
                    d.add(&value(f, "name")?, "", f["rev"].as_str().unwrap_or(""))?
                }
                if v["has_more"] != true {
                    break;
                }
                r = post(
                    a,
                    &format!("{DB}/list_folder/continue"),
                    json!({"cursor":value(&v,"cursor")?}),
                )
                .await?
            }
        }
        base => {
            let u = format!("{}/Mygent/", base.strip_prefix("dav+").ok_or(BAD)?);
            let h = [("Depth", "1"), ("Content-Type", "application/xml")];
            let xml=br#"<propfind xmlns="DAV:"><prop><getetag/><quota-available-bytes/></prop></propfind>"#;
            let mut r = call(a, "PROPFIND", &u, &h, xml).await?;
            if r.status == 404 {
                ok(call(a, "MKCOL", &u, &[], &[]).await?)?;
                r = call(a, "PROPFIND", &u, &h, xml).await?
            }
            d.dav(&ok(r)?.body, &u)?
        }
    }
    Ok(d)
}

fn graph_download(s: &str) -> Result<()> {
    let u = url::Url::parse(s).map_err(|_| BAD)?;
    if u.scheme() != "https"
        || u.port().is_some()
        || u.password().is_some()
        || !u.username().is_empty()
        || ![
            ".1drv.com",
            ".sharepoint.com",
            ".onedrive.live.com",
            ".storage.live.com",
        ]
        .iter()
        .any(|suffix| u.host_str().is_some_and(|s| s.ends_with(suffix)))
    {
        return Err(BAD.into());
    }
    Ok(())
}
async fn download(a: &Access, e: &Entry) -> Result<(String, V)> {
    let (id, file) = e.file.split_once('/').ok_or(BAD)?;
    let n = name(id)?;
    let r = match a.base.as_str() {
        "google" => {
            call(
                a,
                "GET",
                &format!("{DRIVE}/{}?alt=media", drive_id(file)?),
                &[],
                &[],
            )
            .await?
        }
        "onedrive" => {
            let v = get(
                a,
                &format!("{GRAPH}/root:/Mygent/{n}?$select=id,@microsoft.graph.downloadUrl"),
            )
            .await?;
            let u = value(&v, "@microsoft.graph.downloadUrl")?;
            graph_download(&u)?;
            transport::http(&u, "", "GET", &[], &[]).await?
        }
        "dropbox" => {
            call(
                a,
                "POST",
                "https://content.dropboxapi.com/2/files/download",
                &[(
                    "Dropbox-API-Arg",
                    &json!({"path":format!("/Mygent/{n}")}).to_string(),
                )],
                &[],
            )
            .await?
        }
        base => {
            call(
                a,
                "GET",
                &format!("{}/Mygent/{n}", base.strip_prefix("dav+").ok_or(BAD)?),
                &[],
                &[],
            )
            .await?
        }
    };
    Ok((id.into(), open(&a.pass, &ok(r)?.body).await?))
}
async fn upload(
    a: &Access,
    folder: &mut Folder,
    id: &str,
    last: Option<&str>,
    raw: &[u8],
) -> Result<()> {
    let n = name(id)?;
    let old = folder.index.get(id);
    if old.map(|e| e.digest.as_str()) != last || last == Some("") {
        return Err(CHANGED.into());
    }
    let guard = if let Some(tag) = last {
        ("If-Match", tag)
    } else {
        ("If-None-Match", "*")
    };
    let (file, rev) = match a.base.as_str() {
        "google" => {
            let suffix = if let Some(e) = old {
                format!("/{}", drive_id(e.file.split_once('/').ok_or(BAD)?.1)?)
            } else {
                String::new()
            };
            let meta = if old.is_some() {
                json!({})
            } else {
                json!({"name":n,"parents":[folder.parent]})
            };
            let start=ok(call(a,if old.is_some(){"PATCH"}else{"POST"},&format!("https://www.googleapis.com/upload/drive/v3/files{suffix}?uploadType=resumable&fields=id,version"),&[JSON,("X-Upload-Content-Type","application/json")],meta.to_string().as_bytes()).await?)?;
            if !start
                .location
                .starts_with("https://www.googleapis.com/upload/drive/")
            {
                return Err(BAD.into());
            }
            let res = parse(&ok(call(a, "PUT", &start.location, &[JSON], raw).await?)?)?;
            (
                drive_id(&value(&res, "id")?)?.to_string(),
                value(&res, "version")?,
            )
        }
        "onedrive" => {
            let res = parse(&ok(call(
                a,
                "PUT",
                &format!("{GRAPH}/root:/Mygent/{n}:/content"),
                &[JSON, guard],
                raw,
            )
            .await?)?)?;
            (String::new(), value(&res, "eTag")?)
        }
        "dropbox" => {
            let mode = last
                .map(|r| json!({".tag":"update","update":r}))
                .unwrap_or(json!("add"));
            let arg = json!({"path":format!("/Mygent/{n}"),"mode":mode}).to_string();
            let res = parse(&ok(call(
                a,
                "POST",
                "https://content.dropboxapi.com/2/files/upload",
                &[
                    ("Content-Type", "application/octet-stream"),
                    ("Dropbox-API-Arg", &arg),
                ],
                raw,
            )
            .await?)?)?;
            (String::new(), value(&res, "rev")?)
        }
        base => {
            if last.is_some_and(|v| !checked_tag(v)) {
                return Err("WebDAV requires a strong ETag to update safely.".into());
            }
            let u = format!("{}/Mygent/{n}", base.strip_prefix("dav+").ok_or(BAD)?);
            let res = ok(call(a, "PUT", &u, &[JSON, guard], raw).await?)?;
            let tag = if checked_tag(&res.etag) {
                res.etag
            } else {
                let verify = ok(call(a, "GET", &u, &[], &[]).await?)?;
                if verify.body != raw || !checked_tag(&verify.etag) {
                    return Err("Uploaded, but no verified strong ETag. Review the copy.".into());
                }
                verify.etag
            };
            (String::new(), tag)
        }
    };
    folder.index.remove(id);
    folder.add(&n, &file, &rev)
}
async fn seal(pass: &str, data: &V) -> Result<Vec<u8>> {
    let b = transport::crypt(pass, FORMAT, encode(data)?, true).await?;
    let raw=json!({"format":FORMAT,"salt":STANDARD.encode(&b[4..20]),"iv":STANDARD.encode(&b[20..32]),"ciphertext":STANDARD.encode(&b[32..])}).to_string().into_bytes();
    if raw.len() > MAX {
        return Err("Encrypted backup exceeds 8 MiB.".into());
    }
    Ok(raw)
}
async fn open(pass: &str, raw: &[u8]) -> Result<V> {
    decode(&open_blob(pass, raw, &[FORMAT]).await?)
}
pub(super) async fn open_blob(pass: &str, raw: &[u8], allowed: &[&str]) -> Result<Vec<u8>> {
    if raw.len() > MAX {
        return Err(OPEN.into());
    }
    let obj: V = serde_json::from_slice(raw).map_err(|_| OPEN)?;
    let format = obj["format"].as_str().ok_or(OPEN)?;
    if !allowed.contains(&format) {
        return Err(OPEN.into());
    }
    let field = |k: &str| {
        STANDARD
            .decode(obj[k].as_str().unwrap_or(""))
            .map_err(|_| OPEN)
    };
    let s = field("salt")?;
    let iv = field("iv")?;
    let c = field("ciphertext")?;
    if s.len() != 16 || iv.len() != 12 || c.len() < 16 {
        return Err(OPEN.into());
    }
    transport::crypt(
        pass,
        format,
        [b"MGB1".as_slice(), &s, &iv, &c].concat(),
        false,
    )
    .await
}
fn document(id: &str, s: Snapshot) -> Result<V> {
    if id == SETTINGS
        || !key(id)
        || !s.valid()
        || s.messages.len() > 20000
        || s.messages
            .iter()
            .any(|m| m.content.encode_utf16().count() > 2000000)
    {
        return Err("Unsupported chat size or structure.".into());
    }
    let time = now();
    let title = s
        .messages
        .first()
        .map(|m| m.content.chars().take(60).collect::<String>())
        .unwrap_or_default();
    let files = s
        .code
        .into_iter()
        .map(|(n, text)| json!({"path":format!("/{n}"),"text":text}))
        .collect::<Vec<_>>();
    let events = if s.prompts.is_empty()
        && s.requests.is_empty()
        && s.calls.is_empty()
        && s.exchanges.is_empty()
    {
        json!([])
    } else {
        json!([{"kind":"rune","prompts":s.prompts,"requests":s.requests,"calls":s.calls,"exchanges":s.exchanges}])
    };
    Ok(
        json!({"version":1,"id":id,"time":time,"phase":if s.pending{"running"}else{"complete"},"chat":{"title":title,"updated":time,"messages":s.messages},"project":s.project,"files":files,"events":events}),
    )
}
fn snapshot(id: &str, mut v: V) -> Result<Snapshot> {
    if !key(id)
        || id == SETTINGS
        || v["version"] != 1
        || v["id"] != id
        || !v["time"].is_u64()
        || !matches!(
            v["phase"].as_str(),
            Some("running" | "complete" | "interrupted" | "saved")
        )
    {
        return Err(OPEN.into());
    }
    let events = v["events"].as_array().ok_or(OPEN)?;
    let mut s = Snapshot::read(&Chat::default());
    if let [event] = events.as_slice()
        && event["kind"] == "rune"
    {
        s.prompts = serde_json::from_value(event["prompts"].clone()).map_err(|_| OPEN)?;
        s.requests = serde_json::from_value(event["requests"].clone()).map_err(|_| OPEN)?;
        s.calls = serde_json::from_value(event["calls"].clone()).map_err(|_| OPEN)?;
        s.exchanges = serde_json::from_value(event["exchanges"].clone()).map_err(|_| OPEN)?;
    } else {
        // Keep foreign tool events as inert archive text, never as instructions.
        for e in events {
            s.prompts.push(e.to_string())
        }
    }
    for f in v["files"].as_array().ok_or(OPEN)? {
        let path = f["path"]
            .as_str()
            .and_then(|n| n.strip_prefix('/'))
            .ok_or(OPEN)?;
        s.code
            .push((path.into(), f["text"].as_str().ok_or(OPEN)?.into()))
    }
    s.project = v["project"].as_str().ok_or(OPEN)?.into();
    s.messages = serde_json::from_value(v["chat"]["messages"].take()).map_err(|_| OPEN)?;
    s.pending = s.messages.last().is_some_and(|m| m.role == "user");
    if !s.valid() {
        return Err("Unsupported history or file paths. Remote copy preserved.".into());
    }
    Ok(s)
}

pub(super) async fn run(a: Access, job: Job, report: impl Fn(&'static str)) -> Result<Done> {
    if !valid_base(&a.base)
        || a.token.len() > 8192
        || !a.token.bytes().all(|b| b.is_ascii_graphic())
    {
        return Err(BAD.into());
    }
    if a.token.is_empty() && !a.base.starts_with("dav+") {
        return Err("Unlock to check this service with its access token.".into());
    }
    if a.pass.chars().count() < 12 {
        return Err("Unlock to check backups with your passphrase.".into());
    }
    let mut result = Done {
        index: None,
        stamp: String::new(),
        restore: None,
        settings: None,
    };
    if let Job::Read(e) = job {
        let (id, data) = download(&a, &e).await?;
        if id == SETTINGS {
            let cfg: Settings = serde_json::from_value(data).map_err(|_| OPEN)?;
            cfg.validate()?;
            result.settings = Some(cfg)
        } else {
            result.restore = Some(snapshot(&id, data)?)
        }
        return Ok(result);
    }
    let mut d = list(&a).await?;
    let write = match job {
        Job::Put(id, s, last) => {
            // Prove the unlocked key can actually decrypt this chat before
            // replacing a prior session's copy. The folder list alone is public metadata.
            if s.verify_previous
                && let Some(previous) = &last
            {
                let entry = d
                    .index
                    .get(&id)
                    .filter(|e| &e.digest == previous)
                    .ok_or(CHANGED)?;
                report("Checking prior checkpoint");
                let (_, data) = download(&a, entry).await?;
                let prior = snapshot(&id, data)?;
                if prior.messages.len() > s.messages.len() {
                    return Err(CHANGED.into());
                }
            }
            let obj = document(&id, s)?;
            Some((id, obj, last))
        }
        Job::SaveSettings(cfg, last) => {
            cfg.validate()?;
            Some((SETTINGS.into(), json!(cfg), last))
        }
        _ => None,
    };
    if let Some((id, obj, last)) = write {
        if d.index.get(&id).map(|v| &v.digest) != last.as_ref() {
            return Err(CHANGED.into());
        }
        report("2/4 · Compressing and encrypting");
        let body = seal(&a.pass, &obj).await?;
        report("3/4 · Checking available space");
        let available = quota(&a, d.space).await?;
        if let Some(remaining) = available
            && remaining < body.len() as u64
        {
            return Err(format!(
                "Storage full. Need {} bytes, {remaining} available.",
                body.len()
            ));
        }
        report(if available.is_some() {
            "4/4 · Saving checkpoint"
        } else {
            "4/4 · Saving · capacity unknown"
        });
        upload(&a, &mut d, &id, last.as_deref(), &body).await?;
    }
    result.stamp = digest(&serde_json::to_vec(&d.index).map_err(|_| BAD)?);
    result.index = Some(d.index);
    Ok(result)
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;
    use library_net::blocking;
    const ID: &str = "12345678901234567890123456789012";

    #[test]
    fn provider_capacity_and_redirects() {
        assert_eq!(
            free(
                "google",
                &json!({"storageQuota":{"usage":"16","limit":"100"}})
            ),
            Some(84)
        );
        assert_eq!(
            free("google", &json!({"storageQuota":{"usage":"16"}})),
            None
        );
        assert_eq!(free("onedrive", &json!({"quota":{"remaining":0}})), Some(0));
        assert_eq!(
            free(
                "dropbox",
                &json!({"allocation":{".tag":"team","used":12,"allocated":16},"used":1})
            ),
            Some(4)
        );
        assert_eq!(
            free(
                "dropbox",
                &json!({"allocation":{".tag":"individual","allocated":16},"used":1})
            ),
            Some(15)
        );
        assert!(graph_download("https://tenant.sharepoint.com/item?e=abc").is_ok());
        for u in [
            "https://tenant.sharepoint.com.evil.invalid/item",
            "https://a:pw@tenant.sharepoint.com/",
            "http://a.1drv.com/",
        ] {
            assert!(graph_download(u).is_err())
        }
        assert!(drive_id("../../metadata").is_err());
        let mut folder = Folder::default();
        folder.dav(format!(r#"<multistatus xmlns="DAV:"><response><href>/Mygent/</href><quota-available-bytes>42</quota-available-bytes></response><response><href>/Mygent/chat-{ID}.json</href><getetag>"ok"</getetag></response><response><href>/Mygent/settings.json</href><getetag>"cfg"</getetag></response></multistatus>"#).as_bytes(),"https://example.org/Mygent/").unwrap();
        assert_eq!(folder.space, Some(42));
        assert_eq!(folder.index[ID].digest, "\"ok\"");
        assert!(folder.index.contains_key(SETTINGS));
        assert!(folder.add("settings.json", "", "").is_err());
    }
    #[test]
    fn shared_checkpoint_node_webcrypto_roundtrip() {
        use std::process::{Command, Stdio};
        let mut c = Chat::default();
        c.project = "Project".into();
        c.messages = vec![
            Message {
                role: "user".into(),
                content: "Синхронізація".into(),
            },
            Message {
                role: "assistant".into(),
                content: "Test".into(),
            },
        ];
        c.backup
            .code
            .push(("code.rs".into(), "fn main() {}".into()));
        c.backup.prompts.push("instructions".into());
        c.backup.requests.push(vec![0, 0]);
        c.backup
            .code
            .push(("src/module.rs".into(), "mod core;".into()));
        let obj = document(ID, Snapshot::read(&c)).unwrap();
        let mut corrupt = obj.clone();
        corrupt["files"][0]["path"] = json!("/src/../private");
        assert!(snapshot(ID, corrupt).is_err());
        let pass = random_id().unwrap();
        let raw = blocking(seal(&pass, &obj)).unwrap();
        assert!(blocking(open("wrong-password", &raw)).is_err());
        let script = r#"
 import {readFileSync} from 'node:fs'
 import {pack,unpack} from './apps/web/chat-cloud.js'
 import {materialFor} from './apps/web/cloud.js'
 import {review} from './apps/web/chat-backup.js'
 import assert from 'node:assert/strict'
 const [pass,raw,id]=JSON.parse(readFileSync(0,'utf8'))
 const key=await materialFor(pass)
 const data=await unpack(raw,key)
 const item=review(data,id)
 assert.equal(item.chat.messages[0].content,'Синхронізація')
 assert.equal(item.files[0].path,'/code.rs')
 assert.equal(item.files[1].path,'/src/module.rs')
 assert.deepEqual(item.events[0].requests,[[0,0]])
 data.chat.messages[1].content='Reviewed by web'
 process.stdout.write(await pack(data,key))
 "#;
        let mut child = Command::new("node")
            .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .args(["--input-type=module", "-e", script])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        serde_json::to_writer(
            child.stdin.take().unwrap(),
            &(&pass, std::str::from_utf8(&raw).unwrap(), ID),
        )
        .unwrap();
        let out = child.wait_with_output().unwrap();
        assert!(out.status.success());
        let v = blocking(open(&pass, &out.stdout)).unwrap();
        assert!(snapshot(SETTINGS, v.clone()).is_err());
        let chat = snapshot(ID, v).unwrap().restore();
        assert_eq!(chat.messages[1].content, "Reviewed by web");
        assert_eq!(chat.backup.requests, vec![vec![0, 0]]);
        assert_eq!(chat.backup.code, c.backup.code);
        assert!(chat.backup.id.is_empty());
    }
}
