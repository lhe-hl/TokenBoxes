use std::fmt;

/// Maximum positive integer representable without precision loss in JS (`Number.MAX_SAFE_INTEGER`).
const MAX_SAFE_INTEGER: u128 = 9_007_199_254_740_991;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProtobufError {
    Varint,
    FieldNumber,
    Length,
    WireType,
    Truncated,
}

impl fmt::Display for ProtobufError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Varint => write!(f, "invalid protobuf varint"),
            Self::FieldNumber => write!(f, "invalid protobuf field number 0"),
            Self::Length => write!(f, "invalid protobuf length-delimited field"),
            Self::WireType => write!(f, "unsupported protobuf wire type"),
            Self::Truncated => write!(f, "truncated protobuf fixed-width field"),
        }
    }
}

impl std::error::Error for ProtobufError {}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProtoField<'a> {
    Varint { number: u64, value: u128 },
    Bytes { number: u64, value: &'a [u8] },
}

/// Read an unsigned base-128 varint starting at `offset` (up to 10 bytes / shift <= 63).
pub fn read_varint(buffer: &[u8], offset: usize) -> Result<(u128, usize), ProtobufError> {
    let mut value: u128 = 0;
    let mut shift: u32 = 0;
    let mut position = offset;

    while position < buffer.len() && shift <= 63 {
        let byte = buffer[position];
        position += 1;
        value |= u128::from(byte & 0x7f) << shift;
        if (byte & 0x80) == 0 {
            return Ok((value, position));
        }
        shift += 7;
    }

    Err(ProtobufError::Varint)
}

/// Decode top-level Protobuf fields (wire types 0, 1, 2, 5) with strict bounds checking.
pub fn decode_fields(buffer: &[u8]) -> Result<Vec<ProtoField<'_>>, ProtobufError> {
    let mut fields = Vec::new();
    let mut offset = 0usize;

    while offset < buffer.len() {
        let (tag_value, next_offset) = read_varint(buffer, offset)?;
        offset = next_offset;

        let field_number = u64::try_from(tag_value >> 3).map_err(|_| ProtobufError::FieldNumber)?;
        let wire = (tag_value & 7) as u8;
        if field_number == 0 {
            return Err(ProtobufError::FieldNumber);
        }

        match wire {
            0 => {
                let (decoded, after) = read_varint(buffer, offset)?;
                offset = after;
                fields.push(ProtoField::Varint {
                    number: field_number,
                    value: decoded,
                });
            }
            2 => {
                let (len_raw, after) = read_varint(buffer, offset)?;
                offset = after;
                if len_raw > MAX_SAFE_INTEGER {
                    return Err(ProtobufError::Length);
                }
                let size = usize::try_from(len_raw).map_err(|_| ProtobufError::Length)?;
                let end = offset.checked_add(size).ok_or(ProtobufError::Length)?;
                if end > buffer.len() {
                    return Err(ProtobufError::Length);
                }
                fields.push(ProtoField::Bytes {
                    number: field_number,
                    value: &buffer[offset..end],
                });
                offset = end;
            }
            1 => {
                let end = offset.checked_add(8).ok_or(ProtobufError::Truncated)?;
                if end > buffer.len() {
                    return Err(ProtobufError::Truncated);
                }
                offset = end;
            }
            5 => {
                let end = offset.checked_add(4).ok_or(ProtobufError::Truncated)?;
                if end > buffer.len() {
                    return Err(ProtobufError::Truncated);
                }
                offset = end;
            }
            _ => return Err(ProtobufError::WireType),
        }
    }

    Ok(fields)
}

/// Return the first length-delimited byte slice matching `field_number`.
pub fn field_bytes<'a>(fields: &[ProtoField<'a>], field_number: u64) -> Option<&'a [u8]> {
    fields.iter().find_map(|field| match field {
        ProtoField::Bytes { number, value } if *number == field_number => Some(*value),
        _ => None,
    })
}

/// Return the first UTF-8 text field matching `field_number`, trimmed and rejecting embedded NULs.
pub fn field_text(fields: &[ProtoField<'_>], field_number: u64) -> String {
    let Some(bytes) = field_bytes(fields, field_number) else {
        return String::new();
    };
    if bytes.is_empty() {
        return String::new();
    }
    let text = String::from_utf8_lossy(bytes);
    let trimmed = text.trim();
    if !trimmed.is_empty() && !trimmed.contains('\0') {
        trimmed.to_string()
    } else {
        String::new()
    }
}

/// Return the first positive safe-integer varint matching `field_number`, or `0`.
pub fn varint(fields: &[ProtoField<'_>], field_number: u64) -> u64 {
    let found = fields.iter().find_map(|field| match field {
        ProtoField::Varint { number, value } if *number == field_number => Some(*value),
        _ => None,
    });
    match found {
        Some(v) if v > 0 && v <= MAX_SAFE_INTEGER => v as u64,
        _ => 0,
    }
}

/// Decode a google.protobuf.Timestamp message (`seconds = field 1`, `nanos = field 2`) into epoch ms.
pub fn timestamp_message(blob: &[u8]) -> Option<i64> {
    let fields = decode_fields(blob).ok()?;
    let seconds = varint(&fields, 1);
    if seconds == 0 {
        return None;
    }
    let nanos = varint(&fields, 2).min(999_999_999);
    let secs_ms = i64::try_from(seconds).ok()?.checked_mul(1000)?;
    secs_ms.checked_add((nanos / 1_000_000) as i64)
}

#[cfg(test)]
pub(crate) mod test_helpers {
    pub fn encode_varint(mut value: u64) -> Vec<u8> {
        let mut bytes = Vec::new();
        loop {
            let mut byte = (value & 0x7f) as u8;
            value >>= 7;
            if value > 0 {
                byte |= 0x80;
            }
            bytes.push(byte);
            if value == 0 {
                break;
            }
        }
        bytes
    }

    pub fn encode_varint_field(field_number: u64, value: u64) -> Vec<u8> {
        let mut out = encode_varint(field_number << 3);
        out.extend_from_slice(&encode_varint(value));
        out
    }

    pub fn encode_bytes_field(field_number: u64, payload: &[u8]) -> Vec<u8> {
        let mut out = encode_varint((field_number << 3) | 2);
        out.extend_from_slice(&encode_varint(payload.len() as u64));
        out.extend_from_slice(payload);
        out
    }
}

#[cfg(test)]
mod tests {
    use super::test_helpers::*;
    use super::*;

    #[test]
    fn decode_varint_bytes_and_timestamp() {
        let mut ts = Vec::new();
        ts.extend_from_slice(&encode_varint_field(1, 1_780_000_000));
        ts.extend_from_slice(&encode_varint_field(2, 456_789_000));

        assert_eq!(timestamp_message(&ts), Some(1_780_000_000_456));

        let mut msg = Vec::new();
        msg.extend_from_slice(&encode_varint_field(1, 42));
        msg.extend_from_slice(&encode_bytes_field(2, b"  gemini-helium  "));
        // Fixed64 (field 3, wire 1)
        msg.extend_from_slice(&encode_varint((3 << 3) | 1));
        msg.extend_from_slice(&[0u8; 8]);
        // Fixed32 (field 4, wire 5)
        msg.extend_from_slice(&encode_varint((4 << 3) | 5));
        msg.extend_from_slice(&[0u8; 4]);

        let fields = decode_fields(&msg).expect("valid protobuf");
        assert_eq!(varint(&fields, 1), 42);
        assert_eq!(field_text(&fields, 2), "gemini-helium");
    }

    #[test]
    fn decode_rejects_malformed_and_truncated_inputs() {
        // Field number 0
        assert_eq!(
            decode_fields(&[0x00, 0x01]),
            Err(ProtobufError::FieldNumber)
        );
        // Unsupported wire type 3
        assert_eq!(decode_fields(&[(1 << 3) | 3]), Err(ProtobufError::WireType));
        // Truncated varint
        assert_eq!(decode_fields(&[0x08, 0x80]), Err(ProtobufError::Varint));
        // Truncated length-delimited
        assert_eq!(
            decode_fields(&[(2 << 3) | 2, 0x05, 0x01, 0x02]),
            Err(ProtobufError::Length)
        );
        // Truncated fixed64 (wire 1)
        assert_eq!(
            decode_fields(&[(3 << 3) | 1, 0x00, 0x00]),
            Err(ProtobufError::Truncated)
        );
        // Truncated fixed32 (wire 5)
        assert_eq!(
            decode_fields(&[(4 << 3) | 5, 0x00]),
            Err(ProtobufError::Truncated)
        );
    }

    #[test]
    fn field_text_rejects_embedded_nul() {
        let msg = encode_bytes_field(1, b"abc\0def");
        let fields = decode_fields(&msg).expect("valid");
        assert_eq!(field_text(&fields, 1), "");
    }
}
