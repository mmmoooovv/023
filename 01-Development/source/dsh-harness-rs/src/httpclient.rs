//! Tiny HTTP/1.1 JSON client used by the lazy-attach driver to talk to the Host's
//! loopback route (the same way the browser does). Keeps Cookie / Origin semantics.

use std::time::Duration;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

use crate::util::{host_port_of, origin_of};

/// POST a JSON body to an absolute loopback URL (e.g. http://127.0.0.1:PORT/route) and
/// return the response body text. `cookie` is the `dsh-desktop-session=...` pair.
pub async fn post_json(url: &str, body: &str, cookie: &str) -> Result<String, String> {
    let port = host_port_of(url).ok_or_else(|| format!("bad url: {url}"))?;
    let origin = origin_of(url).ok_or_else(|| format!("bad url: {url}"))?;
    let rest = url.split_once("://").map(|(_, r)| r).unwrap_or(url);
    let path = rest.find('/').map(|i| &rest[i..]).unwrap_or("/");
    let host_header = origin.trim_start_matches("http://").trim_start_matches("https://");

    let mut stream = tokio::time::timeout(Duration::from_secs(10), TcpStream::connect(("127.0.0.1", port)))
        .await
        .map_err(|_| "connect timeout".to_string())?
        .map_err(|e| format!("connect: {e}"))?;
    let req = format!(
        "POST {path} HTTP/1.1\r\nHost: {host_header}\r\nOrigin: {origin}\r\nCookie: {cookie}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(req.as_bytes()).await.map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    let _ = tokio::time::timeout(Duration::from_secs(130), stream.read_to_end(&mut out)).await;
    let text = String::from_utf8_lossy(&out).into_owned();
    // Split head/body and decode chunked if needed.
    let Some(pos) = text.find("\r\n\r\n") else {
        return Err(format!("malformed response: {}", text.chars().take(120).collect::<String>()));
    };
    let head = &text[..pos];
    let body_part = &text[pos + 4..];
    let chunked = head.to_ascii_lowercase().contains("transfer-encoding: chunked");
    if chunked {
        Ok(dechunk(body_part))
    } else {
        Ok(body_part.to_string())
    }
}

fn dechunk(mut s: &str) -> String {
    let mut out = String::new();
    loop {
        let Some(nl) = s.find("\r\n") else { break };
        let size = usize::from_str_radix(s[..nl].trim(), 16).unwrap_or(0);
        if size == 0 {
            break;
        }
        let start = nl + 2;
        if start + size > s.len() {
            out.push_str(&s[start..]);
            break;
        }
        out.push_str(&s[start..start + size]);
        s = &s[start + size..];
        if let Some(rest) = s.strip_prefix("\r\n") {
            s = rest;
        }
    }
    out
}
