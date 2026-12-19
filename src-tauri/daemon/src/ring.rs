use std::collections::VecDeque;

/// The latest output of a terminal, up to a limit.
pub(crate) struct Ring {
    bytes: VecDeque<u8>,
    limit: usize,
}

impl Ring {
    pub(crate) fn new(limit: usize) -> Self {
        Self {
            bytes: VecDeque::new(),
            limit,
        }
    }

    pub(crate) fn push(&mut self, chunk: &[u8]) {
        let chunk = &chunk[chunk.len().saturating_sub(self.limit)..];
        let excess = (self.bytes.len() + chunk.len()).saturating_sub(self.limit);
        self.bytes.drain(..excess);
        self.bytes.extend(chunk);
    }

    pub(crate) fn contents(&self) -> Vec<u8> {
        let (older, newer) = self.bytes.as_slices();
        [older, newer].concat()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_fits_comes_back_in_order() {
        let mut ring = Ring::new(8);
        ring.push(b"abc");
        ring.push(b"def");
        assert_eq!(ring.contents(), b"abcdef");
    }

    #[test]
    fn past_the_limit_only_the_latest_stays() {
        let mut ring = Ring::new(4);
        ring.push(b"abc");
        ring.push(b"def");
        assert_eq!(ring.contents(), b"cdef");
        ring.push(b"0123456789");
        assert_eq!(ring.contents(), b"6789");
    }
}
