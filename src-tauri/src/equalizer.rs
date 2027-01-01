//! A five band equalizer for the native player. Changes are heard while a song plays.
use rodio::Source;
use std::{
    f32::consts::PI,
    sync::atomic::{AtomicU32, Ordering::Relaxed},
    time::Duration,
};

const BANDS: [f32; 5] = [60., 230., 910., 3600., 14000.];
static GAINS: [AtomicU32; 5] = [
    AtomicU32::new(0),
    AtomicU32::new(0),
    AtomicU32::new(0),
    AtomicU32::new(0),
    AtomicU32::new(0),
];
/// Extra bass from the effects, on top of the first band.
static BASS: AtomicU32 = AtomicU32::new(0);
static CHANGE: AtomicU32 = AtomicU32::new(0);

/// Called for every effect change, so the limiter also follows the reverb being switched.
pub fn boost(bass: f32) {
    BASS.store(bass.to_bits(), Relaxed);
    CHANGE.fetch_add(1, Relaxed);
}

#[tauri::command]
pub fn equalizer(gains: [f32; 5]) {
    for (slot, gain) in GAINS.iter().zip(gains) {
        let gain = if gain.is_finite() {
            gain.clamp(-12., 12.)
        } else {
            0.
        };
        slot.store(gain.to_bits(), Relaxed);
    }
    CHANGE.fetch_add(1, Relaxed);
}

/// Peaking filter coefficients (b0, b1, b2, a1, a2), from the Audio EQ Cookbook.
fn peak(rate: f32, frequency: f32, gain: f32) -> [f32; 5] {
    let a = 10f32.powf(gain / 40.);
    let w = 2. * PI * frequency.min(rate * 0.45) / rate;
    let alpha = w.sin() / 2.;
    let a0 = 1. + alpha / a;
    [
        (1. + alpha * a) / a0,
        -2. * w.cos() / a0,
        (1. - alpha * a) / a0,
        -2. * w.cos() / a0,
        (1. - alpha / a) / a0,
    ]
}

/// Low shelf from the same cookbook: lifts everything under the corner, which sounds
/// fuller than one narrow bump in the bass.
fn shelf(rate: f32, frequency: f32, gain: f32) -> [f32; 5] {
    let a = 10f32.powf(gain / 40.);
    let w = 2. * PI * frequency.min(rate * 0.45) / rate;
    let (cos, k) = (w.cos(), 2. * a.sqrt() * w.sin() / 2f32.sqrt());
    let a0 = (a + 1.) + (a - 1.) * cos + k;
    [
        a * ((a + 1.) - (a - 1.) * cos + k) / a0,
        2. * a * ((a - 1.) - (a + 1.) * cos) / a0,
        a * ((a + 1.) - (a - 1.) * cos - k) / a0,
        -2. * ((a - 1.) + (a + 1.) * cos) / a0,
        ((a + 1.) + (a - 1.) * cos - k) / a0,
    ]
}

pub struct Equalized<S> {
    inner: S,
    seen: u32,
    filters: Vec<[f32; 5]>,
    // Two delayed values per band, for each channel.
    memory: Vec<[[f32; 2]; 5]>,
    level: f32,
    // Turns down only the moments that would clip, then eases back.
    limit: f32,
    release: f32,
    channel: usize,
}

impl<S: Source> Equalized<S> {
    pub fn new(inner: S) -> Self {
        Self {
            inner,
            seen: u32::MAX,
            filters: Vec::new(),
            memory: Vec::new(),
            level: 1.,
            limit: 1.,
            release: 0.,
            channel: 0,
        }
    }

    fn tune(&mut self) {
        let rate = self.inner.sample_rate() as f32;
        let mut gains = GAINS.each_ref().map(|g| f32::from_bits(g.load(Relaxed)));
        gains[0] += f32::from_bits(BASS.load(Relaxed));
        self.filters = if gains.iter().all(|g| *g == 0.) && !crate::effects::reverberates() {
            Vec::new()
        } else {
            BANDS
                .iter()
                .zip(gains)
                .enumerate()
                .map(|(i, (f, g))| {
                    if i == 0 {
                        shelf(rate, 105., g)
                    } else {
                        peak(rate, *f, g)
                    }
                })
                .collect()
        };
        // Make room for half of the biggest boost. Turning down by all of it left the boosted
        // band no louder than before; the limiter catches the peaks that remain.
        let boost = gains.iter().fold(0f32, |a, g| a.max(*g));
        self.level = 10f32.powf(-boost / 40.);
        let per_second = rate * self.inner.channels().max(1) as f32;
        self.release = 1. - (-1. / (0.25 * per_second)).exp();
        self.memory = vec![[[0.; 2]; 5]; self.inner.channels().max(1) as usize];
        self.channel = 0;
    }
}

impl<S: Source> Iterator for Equalized<S> {
    type Item = f32;
    fn next(&mut self) -> Option<f32> {
        // Only between frames, so the channels stay in step.
        if self.channel == 0 && CHANGE.load(Relaxed) != self.seen {
            self.seen = CHANGE.load(Relaxed);
            self.tune();
        }
        let mut x = self.inner.next()?;
        let channel = self.channel;
        self.channel = (channel + 1) % self.memory.len().max(1);
        if self.filters.is_empty() {
            return Some(x);
        }
        x *= self.level;
        for (band, [b0, b1, b2, a1, a2]) in self.filters.iter().enumerate() {
            let z = &mut self.memory[channel][band];
            let y = b0 * x + z[0];
            z[0] = b1 * x - a1 * y + z[1];
            z[1] = b2 * x - a2 * y;
            x = y;
        }
        if x.abs() * self.limit > 0.98 {
            self.limit = 0.98 / x.abs();
        } else {
            self.limit += (1. - self.limit) * self.release;
        }
        Some(x * self.limit)
    }
}

impl<S: Source> Source for Equalized<S> {
    fn current_span_len(&self) -> Option<usize> {
        self.inner.current_span_len()
    }
    fn channels(&self) -> rodio::ChannelCount {
        self.inner.channels()
    }
    fn sample_rate(&self) -> rodio::SampleRate {
        self.inner.sample_rate()
    }
    fn total_duration(&self) -> Option<Duration> {
        self.inner.total_duration()
    }
    fn try_seek(&mut self, to: Duration) -> Result<(), rodio::source::SeekError> {
        self.inner.try_seek(to)?;
        self.seen = u32::MAX;
        self.channel = 0;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rodio::buffer::SamplesBuffer;

    fn loudness(frequency: f32) -> f32 {
        let samples: Vec<f32> = (0..44100)
            .map(|i| 0.1 * (2. * PI * frequency * i as f32 / 44100.).sin())
            .collect();
        let out: Vec<f32> = Equalized::new(SamplesBuffer::new(1, 44100, samples)).collect();
        (out[22050..].iter().map(|x| x * x).sum::<f32>() / 22050.).sqrt()
    }

    #[test]
    fn boosts_and_stays_within_headroom() {
        equalizer([0.; 5]);
        let flat = loudness(60.);
        equalizer([9., 0., 0., 0., 0.]);
        // The boosted band gets louder; the rest is turned down a little to make room.
        let (bass, mids) = (loudness(60.) / flat, loudness(3600.) / flat);
        println!("60 Hz x{bass:.2}, 3600 Hz x{mids:.2}");
        assert!(bass > 1.3);
        assert!(mids > 0.55 && mids < 0.65);
        // A full-scale song never goes past full scale.
        let full: Vec<f32> = (0..44100)
            .map(|i| (2. * PI * 60. * i as f32 / 44100.).sin())
            .collect();
        assert!(Equalized::new(SamplesBuffer::new(1, 44100, full)).all(|x| x.abs() <= 1.0));
        equalizer([0.; 5]);
    }
}
