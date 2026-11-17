#[derive(Default)]
enum State {
    #[default]
    Ground,
    Escape,
    Intermediate,
    Csi,
    String {
        bell_terminates: bool,
    },
}

#[derive(Default)]
pub(crate) struct TerminalBoundary {
    state: State,
    utf8_remaining: u8,
}

impl TerminalBoundary {
    pub(crate) fn ready(&self) -> bool {
        matches!(self.state, State::Ground) && self.utf8_remaining == 0
    }

    pub(crate) fn feed(&mut self, bytes: &[u8]) {
        // A display snapshot cannot replace an unfinished decoder or control sequence.
        // 显示快照不能替换尚未结束的解码字符或控制序列。
        for &byte in bytes {
            if self.utf8_remaining > 0 {
                if byte & 0xc0 == 0x80 {
                    self.utf8_remaining -= 1;
                    continue;
                }
                self.utf8_remaining = 0;
            }
            if byte == 0x1b {
                self.state = State::Escape;
                continue;
            }
            if matches!(byte, 0x18 | 0x1a) {
                self.state = State::Ground;
                continue;
            }
            match self.state {
                State::Ground => {
                    self.utf8_remaining = match byte {
                        0xc2..=0xdf => 1,
                        0xe0..=0xef => 2,
                        0xf0..=0xf4 => 3,
                        _ => 0,
                    };
                }
                State::Escape => match byte {
                    b'[' => self.state = State::Csi,
                    b']' => {
                        self.state = State::String {
                            bell_terminates: true,
                        }
                    }
                    b'P' | b'X' | b'^' | b'_' => {
                        self.state = State::String {
                            bell_terminates: false,
                        };
                    }
                    0x20..=0x2f => self.state = State::Intermediate,
                    0x30..=0x7e => self.state = State::Ground,
                    _ => {}
                },
                State::Intermediate => {
                    if matches!(byte, 0x30..=0x7e) {
                        self.state = State::Ground;
                    }
                }
                State::Csi => {
                    if matches!(byte, 0x40..=0x7e) {
                        self.state = State::Ground;
                    }
                }
                State::String { bell_terminates } => {
                    if bell_terminates && byte == 0x07 {
                        self.state = State::Ground;
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn incomplete_characters_and_controls_wait_for_their_real_terminator() {
        for bytes in [
            "中".as_bytes(),
            "🦀".as_bytes(),
            b"\x1b[38;2;12;34;56m",
            b"\x1b(0",
            b"\x1b]0;title\x07",
            b"\x1b]0;title\x1b\\",
            b"\x1bP1;2qpayload\x07\x1b\\",
            b"\x1b_payload\x1b\\",
        ] {
            for split in 1..bytes.len() {
                let mut boundary = TerminalBoundary::default();
                boundary.feed(&bytes[..split]);
                assert!(!boundary.ready(), "{bytes:?} split at {split}");
                boundary.feed(&bytes[split..]);
                assert!(boundary.ready(), "{bytes:?} split at {split}");
            }
        }
    }

    #[test]
    fn cancellation_escape_restart_and_invalid_utf8_recover() {
        for bytes in [
            b"\xe4\xb8\x1b[m".as_slice(),
            b"\x1b[12\x18",
            b"\x1b]title\x1a",
            b"\x1b]title\x1b[31m",
            b"\xe4X",
        ] {
            let mut boundary = TerminalBoundary::default();
            for byte in bytes {
                boundary.feed(&[*byte]);
            }
            assert!(boundary.ready(), "{bytes:?}");
        }
    }
}
