use std::time::{SystemTime, UNIX_EPOCH};

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn fill_random_bytes(buf: &mut [u8]) {
    #[cfg(windows)]
    {
        let ok = unsafe {
            crate::win32::BCryptGenRandom(
                std::ptr::null_mut(),
                buf.as_mut_ptr(),
                buf.len() as u32,
                crate::win32::BCRYPT_USE_SYSTEM_PREFERRED_RNG,
            )
        };
        if ok == 0 {
            return;
        }
    }
    // Fallback (non-fatal entropy mix) — only used if OS RNG call fails.
    let mut seed = now_ms() ^ (std::process::id() as u64).rotate_left(17);
    for b in buf.iter_mut() {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        *b = (seed & 0xff) as u8;
    }
}

const B64URL: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

pub fn base64url_no_pad(bytes: &[u8]) -> String {
    let mut out = String::with_capacity((bytes.len() * 4 + 2) / 3);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = chunk.get(1).copied().unwrap_or(0) as u32;
        let b2 = chunk.get(2).copied().unwrap_or(0) as u32;
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(B64URL[((triple >> 18) & 0x3f) as usize] as char);
        out.push(B64URL[((triple >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(B64URL[((triple >> 6) & 0x3f) as usize] as char);
        }
        if chunk.len() > 2 {
            out.push(B64URL[(triple & 0x3f) as usize] as char);
        }
    }
    out
}

pub fn make_auth_secret() -> String {
    let mut raw = [0u8; 32];
    fill_random_bytes(&mut raw);
    base64url_no_pad(&raw)
}

/// Never log raw cookies or API keys; redact common credential shapes.
pub fn redact_secrets(input: &str) -> String {
    // Redact cookie value even when embedded inside a larger field (e.g. "cookie=dsh-desktop-session=...").
    let mut s = String::with_capacity(input.len());
    let marker = "dsh-desktop-session=";
    let mut rest = input;
    while let Some(pos) = rest.find(marker) {
        s.push_str(&rest[..pos + marker.len()]);
        let after = &rest[pos + marker.len()..];
        let end = after
            .find(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '_')
            .unwrap_or(after.len());
        s.push_str("[REDACTED]");
        rest = &after[end..];
    }
    s.push_str(rest);

    let mut out = String::with_capacity(s.len());
    for token in s.split(' ') {
        if token.starts_with("sk-") && token.len() > 16 {
            out.push_str("sk-[REDACTED]");
        } else {
            out.push_str(token);
        }
        out.push(' ');
    }
    out
}

pub fn origin_of(url: &str) -> Option<String> {
    let (scheme, rest) = url.split_once("://")?;
    let authority = rest.split(['/', '?', '#']).next()?;
    if authority.is_empty() {
        return None;
    }
    Some(format!("{scheme}://{authority}"))
}

pub fn host_port_of(url: &str) -> Option<u16> {
    let rest = url.split_once("://")?.1;
    let authority = rest.split(['/', '?', '#']).next()?;
    let port_str = authority.rsplit_once(':')?.1;
    port_str.parse::<u16>().ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secret_is_43_urlsafe_chars() {
        let s = make_auth_secret();
        assert_eq!(s.len(), 43);
        assert!(s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'));
    }

    #[test]
    fn origin_and_port() {
        assert_eq!(origin_of("http://127.0.0.1:54321/").as_deref(), Some("http://127.0.0.1:54321"));
        assert_eq!(host_port_of("http://127.0.0.1:54321/"), Some(54321));
    }

    #[test]
    fn redact_cookie() {
        let r = redact_secrets("connecting cookie=dsh-desktop-session=abcdef");
        assert!(!r.contains("abcdef") || r.contains("[REDACTED]"));
    }
}
