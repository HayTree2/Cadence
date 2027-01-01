//! Speed, pitch and reverb for the native player. Changes are heard while a song plays.
//!
//! Changing the pitch is done by reading the song faster or slower (as a tape would), and changing
//! the speed alone by overlapping short pieces of it (WSOLA). The two together give any mix.
use rodio::Source;
use std::{
    collections::VecDeque,
    f32::consts::PI,
    sync::{
        atomic::{AtomicU32, AtomicU64, Ordering::Relaxed},
        Arc,
    },
    time::Duration,
};

const ONE: u32 = 0x3f80_0000; // 1.0
/// Speed that keeps the pitch, speed that moves it, semitones, reverb (0 to 1).
static VALUES: [AtomicU32; 4] = [
    AtomicU32::new(ONE),
    AtomicU32::new(ONE),
    AtomicU32::new(0),
    AtomicU32::new(0),
];

#[tauri::command]
pub fn effects(speed: f32, tape: f32, pitch: f32, reverb: f32, bass: f32) {
    let within = |v: f32, low: f32, high: f32, usual: f32| {
        if v.is_finite() {
            v.clamp(low, high)
        } else {
            usual
        }
    };
    let values = [
        within(speed, 0.5, 2., 1.),
        within(tape, 0.5, 2., 1.),
        within(pitch, -12., 12., 0.),
        within(reverb, 0., 1., 0.),
    ];
    for (slot, value) in VALUES.iter().zip(values) {
        slot.store(value.to_bits(), Relaxed);
    }
    crate::equalizer::boost(within(bass, 0., 12., 0.));
}

fn values() -> [f32; 4] {
    VALUES.each_ref().map(|v| f32::from_bits(v.load(Relaxed)))
}

/// Reverb adds to the song, so the equalizer's limiter has to stay on while it is used.
pub fn reverberates() -> bool {
    values()[3] > 0.
}

const TAPS: usize = 32;
const PHASES: usize = 256;

/// Windowed-sinc reading of the song at any rate, without the harsh tones plain interpolation adds.
struct Tape {
    rate: f32,
    table: Vec<f32>,
}
impl Tape {
    fn new(rate: f32) -> Self {
        let cut = (1. / rate).min(1.) * 0.96;
        let mut table = Vec::with_capacity((PHASES + 1) * TAPS);
        for phase in 0..=PHASES {
            let start = table.len();
            for tap in 0..TAPS {
                let x = tap as f32 - (TAPS / 2 - 1) as f32 - phase as f32 / PHASES as f32;
                let sinc = if x.abs() < 1e-6 {
                    cut
                } else {
                    (PI * x * cut).sin() / (PI * x)
                };
                let window = 0.5 + 0.5 * (2. * PI * x / TAPS as f32).cos();
                table.push(if x.abs() < TAPS as f32 / 2. {
                    sinc * window
                } else {
                    0.
                });
            }
            let sum: f32 = table[start..].iter().sum();
            table[start..].iter_mut().for_each(|v| *v /= sum);
        }
        Self { rate, table }
    }
}

const COMBS: [usize; 8] = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const PASSES: [usize; 4] = [556, 441, 341, 225];

/// One channel of the classic Schroeder-Moorer room: eight damped echoes, then four smearing filters.
struct Room {
    combs: Vec<(Vec<f32>, usize, f32)>,
    passes: Vec<(Vec<f32>, usize)>,
}
impl Room {
    fn new(rate: u32, channel: usize) -> Self {
        let size = |n: usize| (n + 23 * (channel % 2)) * rate as usize / 44100 + 1;
        Self {
            combs: COMBS.iter().map(|n| (vec![0.; size(*n)], 0, 0.)).collect(),
            passes: PASSES.iter().map(|n| (vec![0.; size(*n)], 0)).collect(),
        }
    }
    fn next(&mut self, x: f32) -> f32 {
        let mut out = 0.;
        for (line, at, low) in &mut self.combs {
            let y = line[*at];
            *low = y * 0.7 + *low * 0.3;
            line[*at] = x * 0.015 + *low * 0.89;
            *at = (*at + 1) % line.len();
            out += y;
        }
        for (line, at) in &mut self.passes {
            let held = line[*at];
            line[*at] = out + held * 0.5;
            *at = (*at + 1) % line.len();
            out = held - out;
        }
        out
    }
}

pub struct Effects<S> {
    inner: S,
    channels: usize,
    rate: u32,
    /// Frames read from the song and still needed, and how many came before them.
    song: Vec<f32>,
    before: usize,
    /// Where the next piece is due in `song`, and where the last one would have gone on.
    due: f64,
    onward: Option<usize>,
    over: bool,
    /// Between the two steps: the right length, not yet the right pitch.
    mid: Vec<f32>,
    at: f64,
    tape: Option<Tape>,
    /// The last few frames played plainly, for the taps that reach back when the tape starts.
    last: Vec<f32>,
    rooms: Vec<Room>,
    out: VecDeque<f32>,
    clock: Arc<AtomicU64>,
}

impl<S: Source> Effects<S> {
    pub fn new(inner: S) -> Self {
        let (channels, rate) = (inner.channels().max(1) as usize, inner.sample_rate());
        Self {
            inner,
            channels,
            rate,
            song: Vec::new(),
            before: 0,
            due: 0.,
            onward: None,
            over: false,
            mid: Vec::new(),
            at: 0.,
            tape: None,
            last: vec![0.; (TAPS / 2 - 1) * channels],
            rooms: Vec::new(),
            out: VecDeque::new(),
            clock: Arc::default(),
        }
    }

    /// The place in the song that is heard now, in seconds. The player's own clock counts what was
    /// played, which is not the same once the speed changes.
    pub fn clock(&self) -> Arc<AtomicU64> {
        self.clock.clone()
    }

    fn have(&self) -> usize {
        self.song.len() / self.channels
    }

    /// Reads on until `frames` are there. False once the song has run out.
    fn read(&mut self, frames: usize) -> bool {
        while !self.over && self.song.len() < frames * self.channels {
            match self.inner.next() {
                Some(x) => self.song.push(x),
                None => self.over = true,
            }
        }
        self.have() >= frames
    }

    fn forget(&mut self) {
        let keep = (self.due as usize)
            .min(self.onward.unwrap_or(usize::MAX))
            .min(self.have());
        // In larger steps, so the rest is not moved for every piece.
        if keep > 8192 {
            self.song.drain(..keep * self.channels);
            self.before += keep;
            self.due -= keep as f64;
            self.onward = self.onward.map(|n| n - keep);
        }
    }

    /// Adds the next piece of the song to `mid`, at `speed` and at its own pitch.
    fn stretch(&mut self, speed: f32) -> bool {
        let c = self.channels;
        if (speed - 1.).abs() < 1e-4 {
            // Carries on from where the last overlapped piece stopped, so nothing clicks.
            let from = self.onward.take().unwrap_or(self.due as usize);
            self.read(from + 512);
            let to = (from + 512).min(self.have());
            if to <= from {
                return false;
            }
            self.mid.extend_from_slice(&self.song[from * c..to * c]);
            self.due = to as f64;
            self.forget();
            return true;
        }
        let frames = |ms: f32| (ms * self.rate as f32 / 1000.) as usize;
        // Longer pieces when slowed down, shorter when sped up: fewer repeats, fewer gaps.
        let piece = frames((90. - 30. * (speed - 0.5)).clamp(45., 90.));
        let (lap, reach) = (frames(12.), frames(16.));
        let due = self.due as usize;
        let onward = *self.onward.get_or_insert(due);
        if !self.read((due + reach + piece).max(onward + lap)) {
            // The end: what is left is played as it is.
            let from = self.onward.take().unwrap_or(due);
            let left = self.have().saturating_sub(from);
            self.mid
                .extend_from_slice(&self.song[from.min(self.have()) * c..]);
            self.due = self.have() as f64;
            return left > 0;
        }
        // The place near `due` that looks most like what would have come next.
        let sum = |frame: usize| self.song[frame * c..(frame + 1) * c].iter().sum::<f32>();
        let ahead: Vec<f32> = (0..lap).step_by(2).map(|i| sum(onward + i)).collect();
        let near: Vec<f32> = (0..reach + lap).map(|i| sum(due + i)).collect();
        let mut best = (f32::MIN, 0);
        for offset in 0..reach {
            let (mut like, mut power) = (0f32, 1e-6f32);
            for (i, a) in ahead.iter().enumerate() {
                let b = near[offset + i * 2];
                like += a * b;
                power += b * b;
            }
            let score = like / power.sqrt();
            if score > best.0 {
                best = (score, offset);
            }
        }
        let start = due + best.1;
        for i in 0..lap {
            let mix = i as f32 / lap as f32;
            for n in 0..c {
                self.mid.push(
                    self.song[(onward + i) * c + n] * (1. - mix)
                        + self.song[(start + i) * c + n] * mix,
                );
            }
        }
        self.mid
            .extend_from_slice(&self.song[(start + lap) * c..(start + piece - lap) * c]);
        self.onward = Some(start + piece - lap);
        self.due += speed as f64 * (piece - lap) as f64;
        self.forget();
        true
    }

    /// Fills `out` with the next moment of sound.
    fn fill(&mut self) -> bool {
        let [speed, tape, pitch, reverb] = values();
        let shift = 2f32.powf(pitch / 12.);
        let (length, rate, c) = (speed / shift, tape * shift, self.channels);
        let plain = (rate - 1.).abs() < 1e-4;
        if plain && self.tape.take().is_some() {
            // Back to the plain song from the frame the tape had reached.
            let reached = (self.at.round() as usize + TAPS / 2 - 1) * c;
            self.mid.drain(..reached.min(self.mid.len()));
            self.at = 0.;
        }
        if plain {
            while self.mid.is_empty() {
                if !self.stretch(length) {
                    return false;
                }
            }
            let back = self.last.len();
            self.last.extend_from_slice(&self.mid);
            self.last.drain(..self.last.len() - back);
            self.out.extend(self.mid.drain(..));
        } else {
            if self.tape.is_none() {
                self.mid.splice(..0, self.last.iter().copied());
                self.at = 0.;
            }
            if self
                .tape
                .as_ref()
                .is_none_or(|t| (t.rate - rate).abs() > 1e-4)
            {
                self.tape = Some(Tape::new(rate));
            }
            while self.mid.len() < (self.at as usize + TAPS + 1) * c {
                if !self.stretch(length) {
                    return false;
                }
            }
            let table = self.tape.take().expect("made above");
            while self.mid.len() >= (self.at as usize + TAPS + 1) * c && self.out.len() < 2048 * c {
                let (frame, part) = (self.at as usize, self.at.fract() as f32 * PHASES as f32);
                let (phase, blend) = (part as usize, part.fract());
                let (a, b) = (
                    &table.table[phase * TAPS..],
                    &table.table[(phase + 1) * TAPS..],
                );
                for n in 0..c {
                    let mut y = 0.;
                    for t in 0..TAPS {
                        y += self.mid[(frame + t) * c + n] * (a[t] + (b[t] - a[t]) * blend);
                    }
                    self.out.push_back(y);
                }
                self.at += rate as f64;
            }
            self.tape = Some(table);
            let done = (self.at as usize).min(self.mid.len() / c);
            self.mid.drain(..done * c);
            self.at -= done as f64;
        }
        if reverb > 0. {
            if self.rooms.is_empty() {
                self.rooms = (0..c).map(|n| Room::new(self.rate, n)).collect();
            }
            for (i, x) in self.out.iter_mut().enumerate() {
                *x = *x * (1. - reverb * 0.35) + self.rooms[i % c].next(*x) * reverb;
            }
        } else {
            self.rooms.clear();
        }
        let waiting = (self.mid.len() / c) as f64 * length as f64;
        let heard = self.before as f64 + self.onward.map_or(self.due, |n| n as f64) - waiting;
        self.clock
            .store((heard.max(0.) / self.rate as f64).to_bits(), Relaxed);
        true
    }
}

impl<S: Source> Iterator for Effects<S> {
    type Item = f32;
    fn next(&mut self) -> Option<f32> {
        while self.out.is_empty() {
            if !self.fill() {
                return None;
            }
        }
        self.out.pop_front()
    }
}

impl<S: Source> Source for Effects<S> {
    fn current_span_len(&self) -> Option<usize> {
        None
    }
    fn channels(&self) -> rodio::ChannelCount {
        self.channels as rodio::ChannelCount
    }
    fn sample_rate(&self) -> rodio::SampleRate {
        self.rate
    }
    fn total_duration(&self) -> Option<Duration> {
        self.inner.total_duration()
    }
    fn try_seek(&mut self, to: Duration) -> Result<(), rodio::source::SeekError> {
        self.inner.try_seek(to)?;
        self.song.clear();
        self.mid.clear();
        self.out.clear();
        self.rooms.clear();
        self.last.fill(0.);
        self.tape = None;
        (self.due, self.at, self.onward, self.over) = (0., 0., None, false);
        self.before = (to.as_secs_f64() * self.rate as f64) as usize;
        self.clock.store(to.as_secs_f64().to_bits(), Relaxed);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rodio::buffer::SamplesBuffer;

    const RATE: usize = 44100;

    fn tone(seconds: usize) -> Vec<f32> {
        (0..RATE * seconds)
            .flat_map(|i| [0.4 * (2. * PI * 440. * i as f32 / RATE as f32).sin(); 2])
            .collect()
    }
    /// Length in seconds, pitch in hertz, the biggest jump between two samples, and the final clock.
    fn play(song: &[f32], set: [f32; 4]) -> (f32, f32, f32, f64) {
        effects(set[0], set[1], set[2], set[3], 0.);
        let mut source = Effects::new(SamplesBuffer::new(2, RATE as u32, song.to_vec()));
        let clock = source.clock();
        let left: Vec<f32> = source.by_ref().step_by(2).collect();
        let middle = &left[left.len() / 4..left.len() * 3 / 4];
        let rises = middle
            .windows(2)
            .filter(|w| w[0] <= 0. && w[1] > 0.)
            .count();
        let jump = middle
            .windows(2)
            .map(|w| (w[1] - w[0]).abs())
            .fold(0., f32::max);
        (
            left.len() as f32 / RATE as f32,
            rises as f32 * RATE as f32 / middle.len() as f32,
            jump,
            f64::from_bits(clock.load(Relaxed)),
        )
    }

    // One test, as the values are shared by the whole program.
    #[test]
    fn speed_pitch_and_reverb_do_what_they_say() {
        let song = tone(4);
        effects(1., 1., 0., 0., 0.);
        let same: Vec<f32> =
            Effects::new(SamplesBuffer::new(2, RATE as u32, song.clone())).collect();
        assert!(
            same == song,
            "an untouched song comes out exactly as it went in"
        );

        for (set, length, pitch) in [
            ([1.5, 1., 0., 0.], 4. / 1.5, 440.),
            ([0.75, 1., 0., 0.], 4. / 0.75, 440.),
            ([1., 1.25, 0., 0.], 4. / 1.25, 550.),
            ([1., 0.8, 0., 0.], 5., 352.),
            ([1., 1., 12., 0.], 4., 880.),
            ([1., 1., -12., 0.], 4., 220.),
        ] {
            let got = play(&song, set);
            println!("{set:?} -> {got:?}");
            assert!((got.0 - length).abs() < 0.12, "length {got:?} for {set:?}");
            assert!(
                (got.1 - pitch).abs() < pitch * 0.01,
                "pitch {got:?} for {set:?}"
            );
            // A click would be a jump far steeper than the tone's own slope.
            assert!(
                got.2 < 0.4 * 2. * PI * pitch / RATE as f32 * 1.4,
                "click {got:?} for {set:?}"
            );
            assert!((got.3 - 4.).abs() < 0.15, "clock {got:?} for {set:?}");
        }

        // After a short sound the room still rings; without reverb there is silence.
        let mut clap = vec![0f32; RATE * 2];
        clap[..200].fill(0.8);
        let ring = |amount: f32| {
            effects(1., 1., 0., amount, 0.);
            let all: Vec<f32> =
                Effects::new(SamplesBuffer::new(2, RATE as u32, clap.clone())).collect();
            all[RATE / 2..RATE]
                .iter()
                .map(|x| x.abs())
                .fold(0., f32::max)
        };
        assert_eq!(ring(0.), 0.);
        assert!(ring(0.6) > 0.001 && ring(0.6) < 1.);

        // Changing it while playing, and seeking.
        effects(1., 1., 0., 0., 0.);
        let mut source = Effects::new(SamplesBuffer::new(2, RATE as u32, song.clone()));
        let mut heard: Vec<f32> = source.by_ref().take(RATE).step_by(2).collect();
        for set in [
            [1., 0.8, 0., 0.],
            [1.3, 1., 0., 0.],
            [1., 1., 0., 0.],
            [1., 1., 3., 0.],
            [1., 1., 0., 0.],
        ] {
            effects(set[0], set[1], set[2], set[3], 0.);
            heard.extend(source.by_ref().take(RATE / 2).step_by(2));
        }
        let jump = heard
            .windows(2)
            .map(|w| (w[1] - w[0]).abs())
            .fold(0., f32::max);
        println!("changing while playing: biggest jump {jump}");
        assert!(jump < 0.06);
        source.try_seek(Duration::from_secs(3)).unwrap();
        assert!((source.by_ref().count() as f32 / 2. / RATE as f32 - 1.).abs() < 0.05);
    }
}
