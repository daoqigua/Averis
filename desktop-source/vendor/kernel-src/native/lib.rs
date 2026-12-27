//! Source implementation of the four active operations in wrapper.js.
use aes_gcm::{
    aead::{AeadCore, AeadInPlace, OsRng},
    Aes256Gcm, KeyInit, Nonce, Tag,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use ed25519_dalek::{pkcs8::DecodePublicKey, Signature, VerifyingKey};
use napi::{Error, Result};
use napi_derive::napi;
use sha2::{Digest, Sha256};

#[napi(js_name = "generateMachineCode")]
pub fn machine(hostname: String, cpu: String, platform: String, total_memory: i64) -> String {
    let seed = format!("{hostname}|{cpu}|{platform}|{total_memory}");
    hex::encode_upper(&Sha256::digest(seed.as_bytes())[..8])
}

#[napi(js_name = "ed25519Verify")]
pub fn verify(data: String, encoded: String, public_key: String) -> bool {
    let Ok(key) = VerifyingKey::from_public_key_pem(&public_key) else {
        return false;
    };
    let Ok(bytes) = STANDARD.decode(encoded) else {
        return false;
    };
    let Ok(signature) = Signature::from_slice(&bytes) else {
        return false;
    };
    key.verify_strict(data.as_bytes(), &signature).is_ok()
}

fn database_cipher(machine_code: &str) -> Aes256Gcm {
    let key = Sha256::digest(format!("{machine_code}|parse-db-v2").as_bytes());
    Aes256Gcm::new(&key)
}

#[napi(js_name = "dbFieldEncrypt")]
pub fn encrypt(plaintext: String, machine_code: String) -> Result<String> {
    if plaintext.is_empty() {
        return Ok(plaintext);
    }
    let mut bytes = plaintext.into_bytes();
    let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
    let tag = database_cipher(&machine_code)
        .encrypt_in_place_detached(&nonce, b"", &mut bytes)
        .map_err(|_| Error::from_reason("Database encryption failed"))?;
    Ok(format!(
        "{}:{}:{}",
        hex::encode(nonce),
        hex::encode(tag),
        hex::encode(bytes)
    ))
}

fn read_field(value: &str, code: &str) -> Option<String> {
    let mut fields = value.splitn(3, ':');
    let nonce: [u8; 12] = hex::decode(fields.next()?).ok()?.try_into().ok()?;
    let tag: [u8; 16] = hex::decode(fields.next()?).ok()?.try_into().ok()?;
    let mut data = hex::decode(fields.next()?).ok()?;
    database_cipher(code)
        .decrypt_in_place_detached(
            Nonce::from_slice(&nonce),
            b"",
            &mut data,
            Tag::from_slice(&tag),
        )
        .ok()?;
    String::from_utf8(data).ok()
}

#[napi(js_name = "dbFieldDecrypt")]
pub fn decrypt(ciphertext: String, machine_code: String) -> String {
    read_field(&ciphertext, &machine_code).unwrap_or(ciphertext)
}
