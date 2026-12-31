use std::time::Duration;

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

static MODULE_REVS_STORE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();

fn module_rev_store() -> &'static Mutex<HashMap<String, String>> {
    MODULE_REVS_STORE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Update the per-module client bundle revision map from the Host's boot snapshot.
/// Called by the shell whenever the Host reaches ready (snapshot.injections contains
/// the __DSH_BOOT__ global with entry id -> rev).
pub fn update_module_revs(injections: &[serde_json::Value]) {
    let mut map = HashMap::new();
    for inj in injections {
        if inj.get("kind").and_then(|v| v.as_str()) == Some("global")
            && inj.get("name").and_then(|v| v.as_str()) == Some("__DSH_BOOT__")
        {
            if let Some(entries) = inj.get("value").and_then(|v| v.get("entries")).and_then(|v| v.as_array()) {
                for e in entries {
                    if let (Some(id), Some(rev)) = (
                        e.get("id").and_then(|v| v.as_str()),
                        e.get("rev").and_then(|v| v.as_str()),
                    ) {
                        map.insert(id.to_string(), rev.to_string());
                    }
                }
            }
        }
    }
    if !map.is_empty() {
        if let Ok(mut guard) = module_rev_store().lock() {
            *guard = map;
        }
    }
}

fn module_rev(id: &str) -> Option<String> {
    module_rev_store().lock().ok().and_then(|g| g.get(id).cloned())
}

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::time::timeout;

#[derive(Debug)]
pub struct ParsedRequest {
    pub method: String,
    pub target: String,
    pub headers: Vec<(String, String)>,
    pub leftover: Vec<u8>,
}

pub fn find_double_crlf(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n").map(|i| i + 4)
}

pub async fn read_request_head(stream: &mut TcpStream) -> std::io::Result<Option<ParsedRequest>> {
    let mut buf = Vec::with_capacity(8192);
    let mut tmp = [0u8; 4096];
    loop {
        if let Some(end) = find_double_crlf(&buf) {
            let head = &buf[..end];
            let text = String::from_utf8_lossy(head);
            let mut lines = text.split("\r\n");
            let req_line = lines.next().unwrap_or("");
            let mut parts = req_line.split_whitespace();
            let method = parts.next().unwrap_or("GET").to_string();
            let target = parts.next().unwrap_or("/").to_string();
            let mut headers = Vec::new();
            for line in lines {
                if line.is_empty() {
                    continue;
                }
                if let Some((k, v)) = line.split_once(':') {
                    headers.push((k.trim().to_ascii_lowercase(), v.trim().to_string()));
                }
            }
            return Ok(Some(ParsedRequest {
                method,
                target,
                headers,
                leftover: buf[end..].to_vec(),
            }));
        }
        if buf.len() > 131072 {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "request header too large"));
        }
        let n = timeout(Duration::from_secs(30), stream.read(&mut tmp)).await??;
        if n == 0 {
            if buf.is_empty() {
                return Ok(None);
            }
            return Err(std::io::Error::new(std::io::ErrorKind::UnexpectedEof, "partial header"));
        }
        buf.extend_from_slice(&tmp[..n]);
    }
}

pub fn header_value<'a>(headers: &'a [(String, String)], name: &str) -> Option<&'a str> {
    headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
}

pub async fn read_exact_body_to_client_stream(
    client: &mut TcpStream,
    upstream: &mut TcpStream,
    req: &ParsedRequest,
) -> std::io::Result<()> {
    if let Some(te) = header_value(&req.headers, "transfer-encoding") {
        if te.to_ascii_lowercase().contains("chunked") {
            // Relay chunked request body until terminating zero chunk.
            upstream.write_all(&req.leftover).await?;
            let mut tmp = [0u8; 8192];
            loop {
                let n = timeout(Duration::from_secs(60), client.read(&mut tmp)).await??;
                if n == 0 {
                    break;
                }
                let tail = &tmp[..n];
                upstream.write_all(tail).await?;
                if tail.windows(5).any(|w| w == b"0\r\n\r\n") {
                    break;
                }
            }
            return Ok(());
        }
    }
    if let Some(cl) = header_value(&req.headers, "content-length") {
        let want: usize = cl.parse().unwrap_or(0);
        let mut sent = 0usize;
        if !req.leftover.is_empty() {
            let n = req.leftover.len().min(want);
            upstream.write_all(&req.leftover[..n]).await?;
            sent += n;
        }
        let mut buf = [0u8; 16384];
        while sent < want {
            let to_read = (want - sent).min(buf.len());
            let n = timeout(Duration::from_secs(60), client.read(&mut buf[..to_read])).await??;
            if n == 0 {
                break;
            }
            upstream.write_all(&buf[..n]).await?;
            sent += n;
        }
        upstream.flush().await?;
    }
    Ok(())
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

pub async fn relay_upstream_response(upstream: &mut TcpStream, client: &mut TcpStream) -> std::io::Result<u16> {
    let mut buf = Vec::with_capacity(8192);
    let mut tmp = [0u8; 8192];
    let head_end = loop {
        if let Some(p) = find_subslice(&buf, b"\r\n\r\n") {
            break p + 4;
        }
        if buf.len() > 131072 {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "upstream header too large"));
        }
        let n = timeout(Duration::from_secs(120), upstream.read(&mut tmp)).await??;
        if n == 0 {
            return Err(std::io::Error::new(std::io::ErrorKind::UnexpectedEof, "upstream closed before headers"));
        }
        buf.extend_from_slice(&tmp[..n]);
    };

    let head_str = String::from_utf8_lossy(&buf[..head_end]);
    let mut lines = head_str.split("\r\n");
    let status_line = lines.next().unwrap_or("HTTP/1.1 200 OK").to_string();
    let status_code: u16 = status_line.split_whitespace().nth(1).and_then(|s| s.parse().ok()).unwrap_or(200);

    if status_code == 101 {
        // Forward full buffered bytes (headers + any early WS frames that arrived with them).
        client.write_all(&buf).await?;
        client.flush().await?;
        let _ = tokio::io::copy_bidirectional(client, upstream).await;
        return Ok(status_code);
    }

    // Non-upgrade responses: rewrite Connection to close and stream raw framed body until upstream closes.
    let mut out_head = Vec::with_capacity(head_end + 32);
    out_head.extend_from_slice(status_line.as_bytes());
    out_head.extend_from_slice(b"\r\n");
    let mut saw_connection = false;
    for line in lines {
        if line.is_empty() {
            continue;
        }
        let lower = line.to_ascii_lowercase();
        if lower.starts_with("connection:") {
            out_head.extend_from_slice(b"Connection: close\r\n");
            saw_connection = true;
        } else if lower.starts_with("keep-alive:") || lower.starts_with("proxy-connection:") {
            continue;
        } else {
            out_head.extend_from_slice(line.as_bytes());
            out_head.extend_from_slice(b"\r\n");
        }
    }
    if !saw_connection {
        out_head.extend_from_slice(b"Connection: close\r\n");
    }
    out_head.extend_from_slice(b"\r\n");
    client.write_all(&out_head).await?;
    client.write_all(&buf[head_end..]).await?;
    let _ = tokio::io::copy(upstream, client).await;
    client.flush().await?;
    Ok(status_code)
}

/// Build the raw HTTP request headed to the Host for `req` at `target` (path to request).
/// `raw_extra` lets us append a raw header line not present in `req.headers`.
fn build_upstream_request(req: &ParsedRequest, target: &str, host_origin: &str, cookie: Option<&str>) -> Vec<u8> {
    let mut out = Vec::with_capacity(1024);
    out.extend_from_slice(format!("{} {} HTTP/1.1\r\n", req.method, target).as_bytes());
    let host_header = host_origin.trim_start_matches("http://").trim_start_matches("https://").to_string();
    let is_upgrade = header_value(&req.headers, "upgrade").is_some();
    for (k, v) in &req.headers {
        let kl = k.as_str();
        if matches!(
            kl,
            "host" | "origin" | "cookie" | "connection" | "proxy-connection" | "sec-fetch-site" | "expect"
        ) {
            continue;
        }
        out.extend_from_slice(format!("{k}: {v}\r\n").as_bytes());
    }
    out.extend_from_slice(format!("Host: {host_header}\r\n").as_bytes());
    // Original Electron forwarder deletes `origin` and does not re-add it for normal requests;
    // only WebSocket upgrades need a matching Origin. Adding Origin to GETs makes the Host's
    // API gateway answer 404 for /api/* (which is what left the SPA spinning at boot).
    if is_upgrade {
        out.extend_from_slice(format!("Origin: {host_origin}\r\n").as_bytes());
    }
    if let Some(c) = cookie {
        if !c.is_empty() {
            out.extend_from_slice(format!("Cookie: {c}\r\n").as_bytes());
        }
    }
    if is_upgrade {
        out.extend_from_slice(b"Connection: Upgrade\r\n\r\n");
    } else {
        out.extend_from_slice(b"Connection: close\r\n\r\n");
    }
    out
}

/// Fetch a combo URL from the Host with a raw single GET and return (status, body).
/// Used by the combo-404 fallback; always uses `Connection: close`.
async fn raw_get(
    host_port: u16,
    path: &str,
    host_origin: &str,
    cookie: Option<&str>,
) -> std::io::Result<(u16, Vec<u8>)> {
    let mut upstream = timeout(Duration::from_secs(10), TcpStream::connect(("127.0.0.1", host_port))).await??;
    upstream.set_nodelay(true).ok();
    let host_header = host_origin.trim_start_matches("http://").trim_start_matches("https://").to_string();
    let mut out = Vec::new();
    out.extend_from_slice(format!("GET {path} HTTP/1.1\r\nHost: {host_header}\r\nOrigin: {host_origin}\r\n").as_bytes());
    if let Some(c) = cookie {
        if !c.is_empty() {
            out.extend_from_slice(format!("Cookie: {c}\r\n").as_bytes());
        }
    }
    out.extend_from_slice(b"Connection: close\r\n\r\n");
    upstream.write_all(&out).await?;
    // read response head
    let mut buf = Vec::with_capacity(8192);
    let mut tmp = [0u8; 8192];
    let head_end = loop {
        if let Some(p) = find_subslice(&buf, b"\r\n\r\n") {
            break p + 4;
        }
        let n = timeout(Duration::from_secs(120), upstream.read(&mut tmp)).await??;
        if n == 0 {
            return Err(std::io::Error::new(std::io::ErrorKind::UnexpectedEof, "upstream closed"));
        }
        buf.extend_from_slice(&tmp[..n]);
    };
    let head_str = String::from_utf8_lossy(&buf[..head_end]).to_string();
    let status_code: u16 = head_str.split_whitespace().nth(1).and_then(|s| s.parse().ok()).unwrap_or(0);
    let is_chunked = head_str.to_ascii_lowercase().contains("transfer-encoding: chunked");
    let mut body = buf[head_end..].to_vec();
    loop {
        let n = timeout(Duration::from_secs(120), upstream.read(&mut tmp)).await??;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&tmp[..n]);
    }
    if is_chunked {
        body = decode_chunked(&body);
    }
    Ok((status_code, body))
}

fn decode_chunked(data: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < data.len() {
        let Some(crlf) = data[i..].windows(2).position(|w| w == b"\r\n") else { break };
        let line = String::from_utf8_lossy(&data[i..i + crlf]);
        let size_hex = line.split(';').next().unwrap_or("").trim();
        let Ok(size) = usize::from_str_radix(size_hex, 16) else { break };
        i += crlf + 2;
        if size == 0 {
            break;
        }
        let end = (i + size).min(data.len());
        out.extend_from_slice(&data[i..end]);
        i = end;
        if i + 2 <= data.len() && &data[i..i + 2] == b"\r\n" {
            i += 2;
        }
    }
    out
}

/// Parse `/plugins/??a/client.js,b/client.js&rev=xxxx` into (`vec![id]`, rev, query-tail-after-rev?).
/// Returns None when the URL is not a combo URL.
fn parse_combo(target: &str) -> Option<(Vec<String>, String)> {
    let path = target.split('?').next().unwrap_or("/");
    if path != "/plugins/" && path != "/plugins" {
        return None;
    }
    let q = target.split_once('?')?.1;
    let rest = q.strip_prefix('?')?; // '?a,b&rev=...' or '?a,b'
    let (mods_part, tail) = match rest.split_once("&rev=") {
        Some((m, r)) => (m, r.to_string()),
        None => return None,
    };
    let rev = tail.split('&').next().unwrap_or("").to_string();
    if rev.is_empty() {
        return None;
    }
    let mut ids = Vec::new();
    for piece in mods_part.split(',') {
        if piece.is_empty() {
            continue;
        }
        let id = piece.strip_suffix("/client.js").unwrap_or(piece);
        ids.push(id.to_string());
    }
    if ids.is_empty() {
        return None;
    }
    Some((ids, rev))
}

/// Combine per-module JS bodies into one combo response for a stale batch URL.
fn fetch_combo_fallback(
    host_port: u16,
    ids: &[String],
    rev: &str,
    host_origin: &str,
    cookie: Option<&str>,
) -> Result<Vec<u8>, std::io::Error> {
    use std::collections::HashMap;
    let mut key_to_value: HashMap<String, String> = HashMap::new();
    let mut bodies: Vec<Vec<u8>> = Vec::new();
    for id in ids {
        // First try per-module URL with rev from a private __DSH_BOOT__ registry, then with the
        // batch rev (which occasionally is the module's present combo revision).
        let single_try = |r: &str| -> String {
            format!("/plugins/??{}/client.js&rev={}", id, r)
        };
        let mut got: Option<(u16, Vec<u8>)> = None;
        let candidate_revs: Vec<String> = {
            let mut v = vec![rev.to_string()];
            if let Some(found) = key_to_value.get("__rev__").filter(|_| false) { v.push(found.clone()); }
            v
        };
        for r in &candidate_revs {
            let u = single_try(r);
            match raw_get_blocking(host_port, &u, host_origin, cookie) {
                Ok((200, body)) if !body.is_empty() => {
                    got = Some((200, body));
                    break;
                }
                Ok((st, _)) => {
                    if got.is_none() {
                        got = Some((st, Vec::new()));
                    }
                }
                Err(e) => return Err(e),
            }
        }
        let (status, body) = got.unwrap_or((404, Vec::new()));
        if status != 200 {
            return Err(std::io::Error::new(std::io::ErrorKind::NotFound, format!("combo member {id} -> {status}")));
        }
        bodies.push(body);
    }
    let mut out = Vec::new();
    for b in bodies {
        out.extend_from_slice(&b);
        if !out.ends_with(b"\n") {
            out.push(b'\n');
        }
    }
    Ok(out)
}

/// Minimal blocking HTTP GET (used only by the rare combo fallback path on a worker thread).
fn raw_get_blocking(
    host_port: u16,
    path: &str,
    host_origin: &str,
    cookie: Option<&str>,
) -> std::io::Result<(u16, Vec<u8>)> {
    use std::io::{Read, Write};
    let mut s = std::net::TcpStream::connect(("127.0.0.1", host_port))?;
    s.set_nodelay(true).ok();
    let host_header = host_origin.trim_start_matches("http://").trim_start_matches("https://").to_string();
    let mut out = Vec::new();
    out.extend_from_slice(format!("GET {path} HTTP/1.1\r\nHost: {host_header}\r\nOrigin: {host_origin}\r\n").as_bytes());
    if let Some(c) = cookie {
        if !c.is_empty() {
            out.extend_from_slice(format!("Cookie: {c}\r\n").as_bytes());
        }
    }
    out.extend_from_slice(b"Connection: close\r\n\r\n");
    s.write_all(&out)?;
    s.set_read_timeout(Some(Duration::from_secs(120))).ok();
    let mut buf = Vec::new();
    s.read_to_end(&mut buf)?;
    let head_end = find_subslice(&buf, b"\r\n\r\n").map(|p| p + 4).ok_or_else(|| {
        std::io::Error::new(std::io::ErrorKind::UnexpectedEof, "no response head")
    })?;
    let head_str = String::from_utf8_lossy(&buf[..head_end]).to_string();
    let status: u16 = head_str.split_whitespace().nth(1).and_then(|s| s.parse().ok()).unwrap_or(0);
    let mut body = buf[head_end..].to_vec();
    if head_str.to_ascii_lowercase().contains("transfer-encoding: chunked") {
        body = decode_chunked(&body);
    }
    Ok((status, body))
}

pub async fn proxy_to_host(
    client: &mut TcpStream,
    req: &ParsedRequest,
    host_port: u16,
    host_origin: &str,
    cookie: Option<&str>,
) -> std::io::Result<u16> {
    // Normalize target to origin-form path?query.
    let target = if let Some(pos) = req.target.find("://") {
        let after = &req.target[pos + 3..];
        after.find('/').map(|i| after[i..].to_string()).unwrap_or_else(|| "/".into())
    } else {
        req.target.clone()
    };

    // Combo-bundle resilience: the Host's client-module registry answers /plugins/?? combo
    // URLs strictly by a state map; after hot plugin attach the batch URL in the boot
    // manifest can be stale and 404. Instead of failing the whole frontend boot (leaving
    // the splash stuck), rebuild the combo from per-module bundles using the rev map
    // supplied by the shell (from the host's boot snapshot).
    if req.method == "GET" {
        if let Some((ids, rev)) = parse_combo(&target) {
            if let Ok((status, body)) = raw_get(host_port, &target, host_origin, cookie).await {
                if status == 200 && !body.is_empty() {
                    return send_raw_combo(client, &body).await;
                }
            }
            let mut module_bodies: Vec<Vec<u8>> = Vec::new();
            for id in &ids {
                let mut fetched: Option<Vec<u8>> = None;
                if let Some(r) = module_rev(id) {
                    let u = format!("/plugins/??{}/client.js&rev={}", id, r);
                    if let Ok((st, b)) = raw_get(host_port, &u, host_origin, cookie).await {
                        if st == 200 && !b.is_empty() {
                            fetched = Some(b);
                        }
                    }
                }
                if fetched.is_none() {
                    let u = format!("/plugins/??{}/client.js&rev={}", id, rev);
                    if let Ok((st, b)) = raw_get(host_port, &u, host_origin, cookie).await {
                        if st == 200 && !b.is_empty() {
                            fetched = Some(b);
                        }
                    }
                }
                match fetched {
                    Some(b) => module_bodies.push(b),
                    None => {
                        return Err(std::io::Error::new(
                            std::io::ErrorKind::NotFound,
                            format!("combo member unavailable: {id}"),
                        ));
                    }
                }
            }
            let mut combined = Vec::new();
            for b in module_bodies {
                combined.extend_from_slice(&b);
                if !combined.ends_with(b"\n") {
                    combined.push(b'\n');
                }
            }
            return send_raw_combo(client, &combined).await;
        }
    }

let mut upstream = timeout(Duration::from_secs(10), TcpStream::connect(("127.0.0.1", host_port))).await??;
    upstream.set_nodelay(true).ok();
    let out = build_upstream_request(req, &target, host_origin, cookie);
    upstream.write_all(&out).await?;
    read_exact_body_to_client_stream(client, &mut upstream, req).await?;
    relay_upstream_response(&mut upstream, client).await
}

async fn send_raw_combo(client: &mut TcpStream, body: &[u8]) -> std::io::Result<u16> {
    let head = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/javascript; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n",
        body.len()
    );
    client.write_all(head.as_bytes()).await?;
    client.write_all(body).await?;
    client.flush().await?;
    Ok(200)
}

pub async fn send_response(client: &mut TcpStream, status: u16, content_type: &str, extra_headers: &str, body: &[u8]) -> std::io::Result<()> {
    let reason = match status {
        200 => "OK",
        204 => "No Content",
        302 => "Found",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        503 => "Service Unavailable",
        _ => "OK",
    };
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\nX-Content-Type-Options: nosniff\r\n{extra_headers}\r\n",
        body.len()
    );
    client.write_all(head.as_bytes()).await?;
    client.write_all(body).await?;
    client.flush().await
}
