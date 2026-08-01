/**
ViTANEURO · AudioEngine
Генерация тестовых звуков, озвучки и анализ аудио-потока пользователя.
ИСПРАВЛЕНО: убран crossOrigin (он ломал локальную озвучку), убран трюк с volume=0,
добавлена диагностика в консоль, чтобы было видно, играет голос или нет.
*/
(function (global) {
  'use strict';

  class AudioEngine {
    constructor() {
      this.ctx = null;
      this.analyser = null;
      this.audioElement = null;
      this.sourceNode = null;
      this.dataArray = null;
      this.timeDomainArray = null;

      this._prevRMS = 0;
      this._onsetHistory = [];
      this._lastOnsetTime = 0;
      this._bpmEstimate = 60;

      this._activeNodes = [];
      this._activeAudioElements = [];
      this._pinkNoiseBuffer = null;
      this._voiceBuffers = {}; // decoded AudioBuffer for voice files
      this._ambientBuffers = {}; // decoded ambient track buffers
      this._ambientTrack = null;
      this._musicProgram = 'flow';
      this._musicProfile = null;
      this.musicSource = null;
      this.musicLowShelf = null;
      this.musicHighShelf = null;
      this.musicHighpass = null;
      this.musicFilter = null;
      this.musicFilterLFO = null;
      this.musicFilterLFOGain = null;
      this.musicPanner = null;
      this.musicPanLFO = null;
      this.musicPanLFOGain = null;
      this.musicCompressor = null;
      this.musicGain = null;

      // Слой частот шума / бинауральных битов по программам (тета/альфа/бета/гамма)
      this._noiseSource = null;
      this._noiseGain = null;
      this._noiseFilter = null;
      this._noiseLP = null;
      this._binauralL = null;
      this._binauralR = null;
      this._binauralGain = null;
      this._binauralPanL = null;
      this._binauralPanR = null;
      this._bandLFO = null;
      this._bandLFOGain = null;
      this._noiseRunning = false;
      this._noiseTargetHz = 10;
      // Слой шума слышен только поверх играющего трека
      this._noiseLayerActive = false;
      this._calibBed = null;
      this._nativePlayback = false;
      this.dryGain = null;
    }

    async init() {
      if (!this.ctx) {
        this.ctx = new (window.AudioContext || window.webkitAudioContext)();
        this.analyser = this.ctx.createAnalyser();
        this.analyser.fftSize = 2048;
        this.analyser.smoothingTimeConstant = 0.8;
        this.dataArray = new Uint8Array(this.analyser.frequencyBinCount);
        this.timeDomainArray = new Uint8Array(this.analyser.fftSize);
        this._pinkNoiseBuffer = this._createPinkNoiseBuffer(2);
        this._initMusicChain();
      }
      if (this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }
    }

    _initMusicChain() {
      this.musicLowShelf = this.ctx.createBiquadFilter();
      this.musicLowShelf.type = 'lowshelf';
      this.musicLowShelf.frequency.value = 250;
      this.musicLowShelf.gain.value = 0;

      this.musicHighShelf = this.ctx.createBiquadFilter();
      this.musicHighShelf.type = 'highshelf';
      this.musicHighShelf.frequency.value = 5000;
      this.musicHighShelf.gain.value = 0;

      this.musicHighpass = this.ctx.createBiquadFilter();
      this.musicHighpass.type = 'highpass';
      this.musicHighpass.frequency.value = 80;
      this.musicHighpass.Q.value = 0.7;

      this.musicFilter = this.ctx.createBiquadFilter();
      this.musicFilter.type = 'lowpass';
      this.musicFilter.frequency.value = 12000;
      this.musicFilter.Q.value = 0.7;

      this.musicFilterLFO = this.ctx.createOscillator();
      this.musicFilterLFO.frequency.value = 0.05;
      this.musicFilterLFOGain = this.ctx.createGain();
      this.musicFilterLFOGain.gain.value = 0;
      this.musicFilterLFO.connect(this.musicFilterLFOGain);
      this.musicFilterLFOGain.connect(this.musicFilter.frequency);
      this.musicFilterLFO.start();

      this.musicDelay = this.ctx.createDelay(1.5);
      this.musicDelay.delayTime.value = 0.35;
      this.musicDelayFeedback = this.ctx.createGain();
      this.musicDelayFilter = this.ctx.createBiquadFilter();
      this.musicDelayFilter.type = 'lowpass';
      this.musicDelayFilter.frequency.value = 1800;
      this.musicDelayGain = this.ctx.createGain();
      this.musicDelayGain.gain.value = 0.18;
      this.musicDelay.connect(this.musicDelayFilter);
      this.musicDelayFilter.connect(this.musicDelayFeedback);
      this.musicDelayFeedback.connect(this.musicDelay);
      this.musicDelay.connect(this.musicDelayGain);

      this.musicPanner = this.ctx.createStereoPanner();
      this.musicPanLFO = this.ctx.createOscillator();
      this.musicPanLFO.frequency.value = 0.03;
      this.musicPanLFOGain = this.ctx.createGain();
      this.musicPanLFOGain.gain.value = 0;
      this.musicPanLFO.connect(this.musicPanLFOGain);
      this.musicPanLFOGain.connect(this.musicPanner.pan);
      this.musicPanLFO.start();

      this.musicCompressor = this.ctx.createDynamicsCompressor();
      this.musicCompressor.threshold.value = -24;
      this.musicCompressor.knee.value = 30;
      this.musicCompressor.ratio.value = 2;
      this.musicCompressor.attack.value = 0.03;
      this.musicCompressor.release.value = 0.25;

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = 1.0;
      this._musicChainWired = false;
      this._mediaElement = null;
    }

    /**
     * Профили частотного слоя шума (бинауральные биты + розовый шум).
     * calm  — тета+альфа 8–13 Гц → дрейф вниз к 4–8
     * focus — альфа+низкая бета 10–20 Гц
     * wake  — бета+гамма 18–40 Гц
     * flow  — медленный дрейф по всем диапазонам 4–40 Гц
     */
    _bandProfile(program) {
      switch (program) {
        case 'calm':
          return {
            beatHz: 10, beatMin: 4, beatMax: 13, driftHz: 0.012, driftDepth: 4,
            noiseVol: 0.028, beatVol: 0.018, noiseTone: 900, label: 'theta+alpha 4–13'
          };
        case 'focus':
          return {
            beatHz: 14, beatMin: 10, beatMax: 20, driftHz: 0.02, driftDepth: 3,
            noiseVol: 0.022, beatVol: 0.02, noiseTone: 1600, label: 'alpha+low-beta 10–20'
          };
        case 'wake':
          return {
            beatHz: 28, beatMin: 18, beatMax: 40, driftHz: 0.04, driftDepth: 8,
            noiseVol: 0.018, beatVol: 0.024, noiseTone: 2800, label: 'beta+gamma 18–40'
          };
        case 'flow':
        default:
          return {
            beatHz: 12, beatMin: 4, beatMax: 40, driftHz: 0.008, driftDepth: 16,
            noiseVol: 0.024, beatVol: 0.016, noiseTone: 1400, label: 'drift 4–40'
          };
      }
    }

    _ensureNoiseLayer() {
      if (!this.ctx || this._noiseRunning) return;
      if (!this._pinkNoiseBuffer) this._pinkNoiseBuffer = this._createPinkNoiseBuffer(2);

      // Розовый шум → bandpass/lowpass → gain
      this._noiseSource = this.ctx.createBufferSource();
      this._noiseSource.buffer = this._pinkNoiseBuffer;
      this._noiseSource.loop = true;

      this._noiseFilter = this.ctx.createBiquadFilter();
      this._noiseFilter.type = 'bandpass';
      this._noiseFilter.frequency.value = 1200;
      this._noiseFilter.Q.value = 0.7;

      this._noiseLP = this.ctx.createBiquadFilter();
      this._noiseLP.type = 'lowpass';
      this._noiseLP.frequency.value = 1800;
      this._noiseLP.Q.value = 0.6;

      this._noiseGain = this.ctx.createGain();
      this._noiseGain.gain.value = 0;

      this._noiseSource.connect(this._noiseFilter);
      this._noiseFilter.connect(this._noiseLP);
      this._noiseLP.connect(this._noiseGain);
      this._noiseGain.connect(this.ctx.destination);

      // Бинауральные биты: carrier ± beat/2
      const carrier = 200;
      this._binauralL = this.ctx.createOscillator();
      this._binauralR = this.ctx.createOscillator();
      this._binauralL.type = 'sine';
      this._binauralR.type = 'sine';
      this._binauralL.frequency.value = carrier;
      this._binauralR.frequency.value = carrier + 10;

      this._binauralPanL = this.ctx.createStereoPanner();
      this._binauralPanR = this.ctx.createStereoPanner();
      this._binauralPanL.pan.value = -1;
      this._binauralPanR.pan.value = 1;

      this._binauralGain = this.ctx.createGain();
      this._binauralGain.gain.value = 0;

      this._binauralL.connect(this._binauralPanL).connect(this._binauralGain);
      this._binauralR.connect(this._binauralPanR).connect(this._binauralGain);
      this._binauralGain.connect(this.ctx.destination);

      // LFO модулирует разницу частот (дрейф beat Hz)
      this._bandLFO = this.ctx.createOscillator();
      this._bandLFO.type = 'sine';
      this._bandLFO.frequency.value = 0.01;
      this._bandLFOGain = this.ctx.createGain();
      this._bandLFOGain.gain.value = 0;
      // LFO → right oscillator frequency (carrier + beat)
      this._bandLFO.connect(this._bandLFOGain);
      this._bandLFOGain.connect(this._binauralR.frequency);

      this._noiseSource.start();
      this._binauralL.start();
      this._binauralR.start();
      this._bandLFO.start();
      this._noiseRunning = true;
      this._trackNode(this._noiseSource);
      this._trackNode(this._binauralL);
      this._trackNode(this._binauralR);
      this._trackNode(this._bandLFO);
    }

    /**
     * Настраивает профиль частот шума.
     * Громкость > 0 только если слой активен (идёт выбранный трек).
     */
    _applyNoiseBand(program) {
      if (!this.ctx) return;
      this._ensureNoiseLayer();
      const p = this._bandProfile(program || this._musicProgram || 'flow');
      const now = this.ctx.currentTime;
      const carrier = 200;
      const beat = p.beatHz;
      this._noiseTargetHz = beat;

      // Тембр / частоты — всегда по программе
      if (this._noiseLP) this._noiseLP.frequency.setTargetAtTime(p.noiseTone, now, 0.8);
      if (this._noiseFilter) {
        this._noiseFilter.frequency.setTargetAtTime(p.noiseTone * 0.7, now, 0.8);
        this._noiseFilter.Q.setTargetAtTime(program === 'focus' ? 1.1 : 0.65, now, 0.8);
      }

      // Бинауральный beat = |fR - fL|
      if (this._binauralL) this._binauralL.frequency.setTargetAtTime(carrier, now, 0.5);
      if (this._binauralR) {
        this._binauralR.frequency.cancelScheduledValues(now);
        if (program === 'calm') {
          // calm: 11 → 6 Гц (альфа → тета), только пока слой слышен
          this._binauralR.frequency.setValueAtTime(carrier + 11, now);
          if (this._noiseLayerActive) {
            this._binauralR.frequency.linearRampToValueAtTime(carrier + 6, now + 45);
          }
        } else {
          this._binauralR.frequency.setTargetAtTime(carrier + beat, now, 0.5);
        }
      }

      if (this._bandLFO) this._bandLFO.frequency.setTargetAtTime(p.driftHz, now, 0.5);
      if (this._bandLFOGain) this._bandLFOGain.gain.setTargetAtTime(p.driftDepth, now, 0.8);

      // Громкость: только поверх музыки
      const nVol = this._noiseLayerActive ? p.noiseVol : 0;
      const bVol = this._noiseLayerActive ? p.beatVol : 0;
      if (this._noiseGain) this._noiseGain.gain.setTargetAtTime(nVol, now, 0.35);
      if (this._binauralGain) this._binauralGain.gain.setTargetAtTime(bVol, now, 0.35);

      console.log('[AudioEngine] noise band →', program, p.label, 'beat~' + beat + 'Hz', 'audible=', this._noiseLayerActive);
    }

    /**
     * Вкл/выкл слой шума: только когда играет выбранный трек.
     */
    setNoiseLayerActive(active) {
      this._noiseLayerActive = !!active;
      if (!this.ctx) return;
      if (active) {
        this._applyNoiseBand(this._musicProgram || 'flow');
      } else {
        const now = this.ctx.currentTime;
        if (this._noiseGain) this._noiseGain.gain.setTargetAtTime(0, now, 0.25);
        if (this._binauralGain) this._binauralGain.gain.setTargetAtTime(0, now, 0.25);
        console.log('[AudioEngine] noise layer muted (no track playing)');
      }
    }

    setMusicProgram(program) {
      this._musicProgram = program;
      if (!this.ctx) return;
      let lowShelfGain = 0;
      let highShelfGain = 0;
      let hpFreq = 80;
      let lpFreq = 14000;
      let compRatio = 2;
      let panDepth = 0.12;
      let filterLFO = 0.03;
      let filterDepth = 300;
      let delayTime = 0.35;
      let delayFeedback = 0.32;
      let delayMix = 0.18;
      let delayLP = 1800;

      switch (program) {
        case 'calm':
          // E↓ H↑ C↓ R ровный — мягкий низ, приглушённый верх
          lowShelfGain = 4;
          highShelfGain = -5;
          hpFreq = 50;
          lpFreq = 9000;
          compRatio = 1.9;
          panDepth = 0.10;
          filterLFO = 0.02;
          filterDepth = 750;
          delayTime = 0.45;
          delayFeedback = 0.30;
          delayMix = 0.22;
          delayLP = 1400;
          break;
        case 'focus':
          // E средний H↑ R↑ — ясный mid/high, меньше размытия
          lowShelfGain = -3;
          highShelfGain = 5;
          hpFreq = 130;
          lpFreq = 15000;
          compRatio = 2.6;
          panDepth = 0.06;
          filterLFO = 0.01;
          filterDepth = 280;
          delayTime = 0.26;
          delayFeedback = 0.22;
          delayMix = 0.12;
          delayLP = 1600;
          break;
        case 'wake':
          // E↑ C↑ R↑ D↑ — яркий спектр, динамика
          lowShelfGain = 6;
          highShelfGain = 8;
          hpFreq = 90;
          lpFreq = 17000;
          compRatio = 4.4;
          panDepth = 0.26;
          filterLFO = 0.12;
          filterDepth = 980;
          delayTime = 0.20;
          delayFeedback = 0.34;
          delayMix = 0.22;
          delayLP = 2100;
          break;
        case 'flow':
        default:
          // всё плавно — сбалансированный дрейф
          lowShelfGain = 3;
          highShelfGain = 4;
          hpFreq = 80;
          lpFreq = 14500;
          compRatio = 2.5;
          panDepth = 0.18;
          filterLFO = 0.07;
          filterDepth = 600;
          delayTime = 0.36;
          delayFeedback = 0.40;
          delayMix = 0.26;
          delayLP = 1900;
          break;
      }

      this.musicLowShelf.gain.setTargetAtTime(lowShelfGain, this.ctx.currentTime, 0.5);
      this.musicHighShelf.gain.setTargetAtTime(highShelfGain, this.ctx.currentTime, 0.5);
      this.musicHighpass.frequency.setTargetAtTime(hpFreq, this.ctx.currentTime, 0.5);
      this.musicFilter.frequency.setTargetAtTime(lpFreq, this.ctx.currentTime, 0.8);
      this.musicCompressor.ratio.setTargetAtTime(compRatio, this.ctx.currentTime, 0.5);
      this.musicPanLFOGain.gain.setTargetAtTime(panDepth, this.ctx.currentTime, 0.8);
      this.musicFilterLFO.frequency.setTargetAtTime(filterLFO, this.ctx.currentTime, 0.5);
      this.musicFilterLFOGain.gain.setTargetAtTime(filterDepth, this.ctx.currentTime, 0.5);
      this.musicDelay.delayTime.setTargetAtTime(delayTime, this.ctx.currentTime, 0.5);
      this.musicDelayFeedback.gain.setTargetAtTime(delayFeedback, this.ctx.currentTime, 0.5);
      this.musicDelayGain.gain.setTargetAtTime(delayMix, this.ctx.currentTime, 0.5);
      this.musicDelayFilter.frequency.setTargetAtTime(delayLP, this.ctx.currentTime, 0.5);

      if (this._musicProfile && typeof this._musicProfile.highFreqCutoff === 'number') {
        const cutoff = Math.min(14000, Math.max(6000, this._musicProfile.highFreqCutoff));
        const profileReduction = Math.max(0, 1 - (cutoff - 6000) / 6000);
        this.musicHighShelf.gain.setTargetAtTime(highShelfGain - profileReduction * 3, this.ctx.currentTime, 0.5);
        this.musicFilter.frequency.setTargetAtTime(Math.max(9000, Math.min(lpFreq, cutoff + 5000)), this.ctx.currentTime, 0.8);
        this.musicDelayGain.gain.setTargetAtTime(delayMix + profileReduction * 0.06, this.ctx.currentTime, 0.5);
      }
      if (this._musicProfile && this._musicProfile.stereoOk === false) {
        this.musicPanLFOGain.gain.setTargetAtTime(panDepth * 0.35, this.ctx.currentTime, 0.5);
        this.musicDelayGain.gain.setTargetAtTime(Math.min(0.16, delayMix), this.ctx.currentTime, 0.5);
      }

      // Профиль шума под программу; громкость только если трек играет
      this._applyNoiseBand(program);
    }

    setMusicProfile(profile) {
      this._musicProfile = profile;
      if (this._musicProgram) this.setMusicProgram(this._musicProgram);
    }

    _wireMusicChainOnce() {
      if (this._musicChainWired || !this.musicLowShelf) return;
      // FX-цепочка (EQ/delay) — один раз
      this.musicLowShelf.connect(this.musicHighShelf);
      this.musicHighShelf.connect(this.musicHighpass);
      this.musicHighpass.connect(this.musicFilter);
      this.musicFilter.connect(this.musicCompressor);
      this.musicCompressor.connect(this.musicPanner);
      this.musicPanner.connect(this.musicGain);
      this.musicPanner.connect(this.musicDelay);
      this.musicGain.connect(this.ctx.destination);
      this.musicDelayGain.connect(this.ctx.destination);
      this.musicGain.gain.value = 1.0;
      // Сухой выход: музыка ВСЕГДА слышна, даже если FX-цепочка «съест» сигнал
      if (!this.dryGain) {
        this.dryGain = this.ctx.createGain();
        this.dryGain.gain.value = 1.0;
        this.dryGain.connect(this.ctx.destination);
      }
      this._musicChainWired = true;
    }

    _connectMusicChain(sourceNode) {
      this._wireMusicChainOnce();
      try { sourceNode.connect(this.musicLowShelf); } catch (e) {}
      try { if (this.dryGain) sourceNode.connect(this.dryGain); } catch (e) {}
    }

    // === ОЗВУЧКА ===
    playVoice(url) {
      return new Promise((resolve, reject) => {
        const playBuffer = (buffer) => {
          try {
            const src = this.ctx.createBufferSource();
            src.buffer = buffer;
            const gain = this.ctx.createGain();
            src.connect(gain).connect(this.ctx.destination);
            src.onended = () => { resolve(); };
            src.start();
            this._trackNode(src);
          } catch (e) {
            console.warn('[voice] playBuffer failed', e);
            resolve();
          }
        };

        if (!this.ctx) {
          this.init().then(() => {
            if (this._voiceBuffers[url]) playBuffer(this._voiceBuffers[url]);
            else this._playVoiceFile(url, resolve, reject);
          });
        } else {
          if (this._voiceBuffers[url]) playBuffer(this._voiceBuffers[url]);
          else this._playVoiceFile(url, resolve, reject);
        }
      });
    }

    // Preload and decode voice file into AudioBuffer (useful to avoid autoplay blocks)
    async preloadVoice(url) {
      if (!this.ctx) await this.init();
      if (this._voiceBuffers[url]) return this._voiceBuffers[url];
      try {
        const res = await fetch(url);
        const ab = await res.arrayBuffer();
        const audioBuffer = await this.ctx.decodeAudioData(ab);
        this._voiceBuffers[url] = audioBuffer;
        return audioBuffer;
      } catch (e) {
        console.warn('[AudioEngine] preloadVoice failed for', url, e);
        return null;
      }
    }

    _playVoiceFile(url, resolve, reject) {
      const audio = new Audio(url);
      this._activeAudioElements.push(audio);
      // ВАЖНО: crossOrigin НЕ ставим — для локальных mp3 он ломает загрузку

      audio.addEventListener('ended', () => {
        console.log('[voice] доиграл:', url);
        const idx = this._activeAudioElements.indexOf(audio);
        if (idx > -1) this._activeAudioElements.splice(idx, 1);
        resolve();
      });
      audio.addEventListener('error', (e) => {
        console.error('[voice] НЕ смог загрузить:', url,
          '→ проверь путь и что запущено через локальный сервер (Live Server), а не двойным кликом');
        const idx = this._activeAudioElements.indexOf(audio);
        if (idx > -1) this._activeAudioElements.splice(idx, 1);
        resolve(); // не ломаем цепочку await
      });

      audio.volume = 1.0;
      audio.play().then(() => {
        console.log('[voice] играет:', url);
      }).catch((err) => {
        console.error('[voice] play() отклонён:', url, err);
        resolve();
      });
    }

    // === ТЕСТОВЫЕ ЗВУКИ ===
    playStereoPan(duration = 15) {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const panner = this.ctx.createStereoPanner();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 440;
      panner.pan.setValueAtTime(-1, this.ctx.currentTime);
      panner.pan.linearRampToValueAtTime(1, this.ctx.currentTime + duration);
      gain.gain.setValueAtTime(0, this.ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.15, this.ctx.currentTime + 1);
      gain.gain.linearRampToValueAtTime(0, this.ctx.currentTime + duration);
      osc.connect(panner).connect(gain).connect(this.ctx.destination);
      osc.start();
      osc.stop(this.ctx.currentTime + duration);
      this._trackNode(osc);
    }

    playFrequencySweep(startFreq = 4000, endFreq = 12000, duration = 10) {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(startFreq, this.ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(endFreq, this.ctx.currentTime + duration);
      gain.gain.setValueAtTime(0, this.ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.1, this.ctx.currentTime + 0.5);
      gain.gain.linearRampToValueAtTime(0, this.ctx.currentTime + duration);
      osc.connect(gain).connect(this.ctx.destination);
      osc.start();
      osc.stop(this.ctx.currentTime + duration + 0.1);
      this._trackNode(osc);
    }

    playPinkNoise(duration = 15) {
      if (!this.ctx || !this._pinkNoiseBuffer) return;
      const source = this.ctx.createBufferSource();
      const gain = this.ctx.createGain();
      source.buffer = this._pinkNoiseBuffer;
      source.loop = true;
      gain.gain.setValueAtTime(0, this.ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.05, this.ctx.currentTime + 2);
      gain.gain.linearRampToValueAtTime(0, this.ctx.currentTime + duration);
      source.connect(gain).connect(this.ctx.destination);
      source.start();
      source.stop(this.ctx.currentTime + duration);
      console.log('[AudioEngine] Pink noise started (volume 0.05)');
      this._trackNode(source);
    }

    playBinauralBeat(leftFreq = 200, rightFreq = 210, duration = 15) {
      if (!this.ctx) return;
      const oscL = this.ctx.createOscillator();
      const oscR = this.ctx.createOscillator();
      const pannerL = this.ctx.createStereoPanner();
      const pannerR = this.ctx.createStereoPanner();
      const gain = this.ctx.createGain();
      oscL.type = 'sine'; oscL.frequency.value = leftFreq;
      oscR.type = 'sine'; oscR.frequency.value = rightFreq;
      pannerL.pan.value = -1;
      pannerR.pan.value = 1;
      gain.gain.setValueAtTime(0, this.ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.025, this.ctx.currentTime + 2);
      gain.gain.linearRampToValueAtTime(0, this.ctx.currentTime + duration);
      oscL.connect(pannerL).connect(gain);
      oscR.connect(pannerR).connect(gain);
      gain.connect(this.ctx.destination);
      oscL.start(); oscR.start();
      oscL.stop(this.ctx.currentTime + duration);
      oscR.stop(this.ctx.currentTime + duration);
      this._trackNode(oscL);
      this._trackNode(oscR);
    }

    async preloadAmbient(url) {
      if (!this.ctx) await this.init();
      if (this._ambientBuffers[url]) return this._ambientBuffers[url];
      try {
        const res = await fetch(url);
        const ab = await res.arrayBuffer();
        const buffer = await this.ctx.decodeAudioData(ab);
        this._ambientBuffers[url] = buffer;
        return buffer;
      } catch (e) {
        console.warn('[AudioEngine] preloadAmbient failed for', url, e);
        return null;
      }
    }

    async playAmbientTrack(url, volume = 0.18, loop = true) {
      if (!this.ctx) await this.init();
      if (this.ctx.state === 'suspended') {
        try { await this.ctx.resume(); } catch (e) {}
      }
      const buffer = this._ambientBuffers[url] || await this.preloadAmbient(url);
      if (!buffer) {
        console.warn('[AudioEngine] Ambient buffer unavailable:', url);
        // Fallback: HTMLAudioElement (если decode/fetch недоступен)
        try {
          const audio = new Audio(url);
          audio.loop = loop;
          audio.volume = 0;
          await audio.play();
          // fade-in
          const steps = 20;
          let i = 0;
          const iv = setInterval(() => {
            i++;
            audio.volume = Math.min(volume, (volume * i) / steps);
            if (i >= steps) clearInterval(iv);
          }, 100);
          this._ambientTrack = { audio, gain: null, source: null, _iv: iv };
          this._activeAudioElements.push(audio);
          console.log('[AudioEngine] Ambient HTMLAudio started:', url);
          return {
            stop: () => {
              try {
                if (this._ambientTrack && this._ambientTrack._iv) clearInterval(this._ambientTrack._iv);
                audio.volume = 0;
                audio.pause();
                audio.currentTime = 0;
              } catch (e) {}
            }
          };
        } catch (e2) {
          console.warn('[AudioEngine] Ambient HTMLAudio also failed', e2);
          return null;
        }
      }
      const source = this.ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = loop;
      const gain = this.ctx.createGain();
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1800, this.ctx.currentTime);
      filter.Q.setValueAtTime(0.7, this.ctx.currentTime);
      gain.gain.setValueAtTime(0, this.ctx.currentTime);
      gain.gain.linearRampToValueAtTime(volume, this.ctx.currentTime + 3);
      source.connect(filter).connect(gain).connect(this.ctx.destination);
      source.start();
      console.log('[AudioEngine] Ambient buffer started:', url);
      this._ambientTrack = { source, gain, audio: null };
      this._trackNode(source);
      return {
        stop: () => {
          if (!this.ctx) return;
          const now = this.ctx.currentTime;
          try {
            gain.gain.cancelScheduledValues(now);
            gain.gain.setValueAtTime(gain.gain.value, now);
            gain.gain.linearRampToValueAtTime(0, now + 2.5);
            source.stop(now + 2.6);
          } catch (e) {}
        }
      };
    }

    /**
     * Полноценный «слой калибровки» для шага 3:
     * ambient + розовый шум + бинаурал. Не зависит от программного noise-layer плеера.
     */
    async playCalibrationBed(options) {
      const opts = options || {};
      const ambientUrl = opts.ambientUrl || 'assets/audio/ambient.mp3';
      const ambientVol = opts.ambientVol != null ? opts.ambientVol : 0.22;
      const noiseVol = opts.noiseVol != null ? opts.noiseVol : 0.06;
      const beatVol = opts.beatVol != null ? opts.beatVol : 0.03;
      const leftFreq = opts.leftFreq || 200;
      const rightFreq = opts.rightFreq || 210;

      if (!this.ctx) await this.init();
      if (this.ctx.state === 'suspended') {
        try { await this.ctx.resume(); } catch (e) {}
      }
      // Гасим только тестовые ноды, не трогаем music chain
      this.stopTestSounds();

      const drone = await this.playAmbientTrack(ambientUrl, ambientVol, true);

      // Розовый шум (отдельный от программного слоя)
      let noiseSrc = null, noiseGain = null;
      if (this._pinkNoiseBuffer) {
        noiseSrc = this.ctx.createBufferSource();
        noiseSrc.buffer = this._pinkNoiseBuffer;
        noiseSrc.loop = true;
        noiseGain = this.ctx.createGain();
        noiseGain.gain.setValueAtTime(0, this.ctx.currentTime);
        noiseGain.gain.linearRampToValueAtTime(noiseVol, this.ctx.currentTime + 1.5);
        noiseSrc.connect(noiseGain).connect(this.ctx.destination);
        noiseSrc.start();
        this._trackNode(noiseSrc);
      }

      // Бинаурал
      const oscL = this.ctx.createOscillator();
      const oscR = this.ctx.createOscillator();
      const panL = this.ctx.createStereoPanner();
      const panR = this.ctx.createStereoPanner();
      const beatGain = this.ctx.createGain();
      oscL.type = 'sine'; oscL.frequency.value = leftFreq;
      oscR.type = 'sine'; oscR.frequency.value = rightFreq;
      panL.pan.value = -1; panR.pan.value = 1;
      beatGain.gain.setValueAtTime(0, this.ctx.currentTime);
      beatGain.gain.linearRampToValueAtTime(beatVol, this.ctx.currentTime + 2);
      oscL.connect(panL).connect(beatGain);
      oscR.connect(panR).connect(beatGain);
      beatGain.connect(this.ctx.destination);
      oscL.start(); oscR.start();
      this._trackNode(oscL); this._trackNode(oscR);

      this._calibBed = { drone, noiseSrc, noiseGain, oscL, oscR, beatGain };
      console.log('[AudioEngine] Calibration bed started');
      return this._calibBed;
    }

    stopCalibrationBed() {
      const bed = this._calibBed;
      if (!bed) return;
      try {
        if (bed.drone && bed.drone.stop) bed.drone.stop();
        if (bed.noiseGain && this.ctx) {
          bed.noiseGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.2);
        }
        if (bed.beatGain && this.ctx) {
          bed.beatGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.2);
        }
        setTimeout(() => {
          try { if (bed.noiseSrc) bed.noiseSrc.stop(); } catch (e) {}
          try { if (bed.oscL) bed.oscL.stop(); } catch (e) {}
          try { if (bed.oscR) bed.oscR.stop(); } catch (e) {}
        }, 400);
      } catch (e) { console.warn(e); }
      this._calibBed = null;
    }

    /** Останавливает только тестовые/временные звуки (не music chain, не program noise nodes) */
    stopTestSounds() {
      this.stopCalibrationBed();
      if (this._ambientTrack) {
        try {
          if (this._ambientTrack.drone && this._ambientTrack.drone.stop) this._ambientTrack.drone.stop();
          if (this._ambientTrack.stop) this._ambientTrack.stop();
          if (this._ambientTrack.gain && this.ctx) {
            const now = this.ctx.currentTime;
            this._ambientTrack.gain.gain.cancelScheduledValues(now);
            this._ambientTrack.gain.gain.setValueAtTime(this._ambientTrack.gain.gain.value, now);
            this._ambientTrack.gain.gain.linearRampToValueAtTime(0, now + 0.4);
          }
          if (this._ambientTrack.source) {
            try { this._ambientTrack.source.stop(this.ctx.currentTime + 0.5); } catch (e) {}
          }
          if (this._ambientTrack.audio) {
            try { this._ambientTrack.audio.pause(); this._ambientTrack.audio.currentTime = 0; } catch (e) {}
          }
          if (this._ambientTrack._iv) clearInterval(this._ambientTrack._iv);
        } catch (e) {}
        this._ambientTrack = null;
      }
      this._activeAudioElements.forEach(audio => {
        try { audio.pause(); audio.currentTime = 0; } catch (e) {}
      });
      this._activeAudioElements = [];
      const keep = new Set([
        this._noiseSource, this._binauralL, this._binauralR, this._bandLFO,
        this.musicFilterLFO, this.musicPanLFO
      ].filter(Boolean));
      this._activeNodes.forEach(node => {
        if (keep.has(node)) return;
        try {
          if (node.stop) node.stop();
          if (node.disconnect) node.disconnect();
        } catch (e) {}
      });
      this._activeNodes = this._activeNodes.filter(n => keep.has(n));
    }

    playAmbientDrone() {
      if (!this.ctx) return null;
      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc1.type = 'sine'; osc1.frequency.value = 110;
      osc2.type = 'triangle'; osc2.frequency.value = 165;
      gain.gain.value = 0.12;
      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(this.ctx.destination);
      osc1.start(); osc2.start();
      console.log('[AudioEngine] Ambient drone started (volume 0.12)');
      this._trackNode(osc1);
      this._trackNode(osc2);
      return {
        stop: () => {
          const now = this.ctx.currentTime;
          gain.gain.cancelScheduledValues(now);
          gain.gain.setValueAtTime(gain.gain.value, now);
          gain.gain.linearRampToValueAtTime(0, now + 1.5);
          console.log('[AudioEngine] Ambient drone stopping');
          setTimeout(() => { try { osc1.stop(); osc2.stop(); } catch (e) {} }, 1600);
        }
      };
    }

    playAmbientMelody(duration = 20) {
      if (!this.ctx) return null;
      const notes = [110, 138.59, 164.81, 196, 220, 261.63];
      const gain = this.ctx.createGain();
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 900;
      filter.Q.value = 1.0;
      gain.gain.setValueAtTime(0, this.ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.09, this.ctx.currentTime + 2);
      gain.gain.linearRampToValueAtTime(0, this.ctx.currentTime + duration);

      const voices = ['sine', 'triangle', 'sine'].map((type, index) => {
        const osc = this.ctx.createOscillator();
        osc.type = type;
        osc.frequency.value = notes[index] || 110;
        osc.connect(filter);
        osc.start();
        this._trackNode(osc);
        return osc;
      });

      filter.connect(gain).connect(this.ctx.destination);

      let idx = 0;
      const updateMelody = () => {
        const base = notes[idx % notes.length];
        const third = base * 1.2599;
        const fifth = base * 1.4983;
        voices[0].frequency.exponentialRampToValueAtTime(base, this.ctx.currentTime + 3.5);
        voices[1].frequency.exponentialRampToValueAtTime(third, this.ctx.currentTime + 3.5);
        voices[2].frequency.exponentialRampToValueAtTime(fifth, this.ctx.currentTime + 3.5);
        filter.frequency.cancelScheduledValues(this.ctx.currentTime);
        filter.frequency.setValueAtTime(900, this.ctx.currentTime);
        filter.frequency.linearRampToValueAtTime(1200, this.ctx.currentTime + 3.5);
        idx += 1;
      };

      updateMelody();
      const interval = setInterval(updateMelody, 4000);
      console.log('[AudioEngine] Ambient melody started');

      return {
        stop: () => {
          clearInterval(interval);
          const now = this.ctx.currentTime;
          gain.gain.cancelScheduledValues(now);
          gain.gain.setValueAtTime(gain.gain.value, now);
          gain.gain.linearRampToValueAtTime(0, now + 2.0);
          voices.forEach(osc => {
            try { osc.stop(now + 2.1); } catch (e) {}
          });
          console.log('[AudioEngine] Ambient melody stopping');
        }
      };
    }

    stopAll() {
      // Полная остановка тестовых звуков + mute программного noise-слоя
      this.stopTestSounds();
      this._noiseLayerActive = false;
      try {
        if (this.ctx && this._noiseGain) this._noiseGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.25);
        if (this.ctx && this._binauralGain) this._binauralGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.25);
      } catch (e) {}
    }

    _trackNode(node) {
      const prevOnended = node.onended;
      this._activeNodes.push(node);
      node.onended = () => {
        if (typeof prevOnended === 'function') {
          try { prevOnended(); } catch (e) { console.warn(e); }
        }
        const idx = this._activeNodes.indexOf(node);
        if (idx > -1) this._activeNodes.splice(idx, 1);
      };
    }

    /** file:// — MediaElementSource даёт тишину (CORS zeroes). Только http(s) или blob. */
    _canUseMediaElementSource(audioElement) {
      if (typeof location !== 'undefined' && location.protocol === 'file:') return false;
      const src = (audioElement && (audioElement.currentSrc || audioElement.src)) || '';
      if (!src) return true;
      // blob/data — ок; file: — нет
      if (/^file:/i.test(src)) return false;
      return true;
    }

    // === АНАЛИЗ / ВОСПРОИЗВЕДЕНИЕ ТРЕКА ПОЛЬЗОВАТЕЛЯ ===
    /**
     * Подключает <audio> к Web Audio ОДИН раз (только http/https/blob).
     * На file:// — нативный вывод в динамики (иначе «таймер есть, звука нет»).
     */
    analyzeAudio(audioElement) {
      if (!audioElement) return;
      this.audioElement = audioElement;

      // --- Режим file:// : НЕ трогаем MediaElementSource ---
      if (!this._canUseMediaElementSource(audioElement)) {
        this._nativePlayback = true;
        console.log('[AudioEngine] native playback mode (file://) — звук через HTMLAudio');
        return;
      }

      if (!this.ctx) {
        console.warn('[AudioEngine] analyzeAudio: AudioContext ещё не готов');
        return;
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      if (!this.musicGain) this._initMusicChain();
      this._wireMusicChainOnce();
      this._nativePlayback = false;

      // Уже подключено к этому же элементу — ничего не рвём
      if (this.sourceNode && this._mediaElement === audioElement) {
        return;
      }

      if (this.sourceNode) {
        console.warn('[AudioEngine] MediaElementSource уже создан, reuse');
        return;
      }

      try {
        this.sourceNode = this.ctx.createMediaElementSource(audioElement);
        this._mediaElement = audioElement;
        this.sourceNode.connect(this.analyser);
        this.sourceNode.connect(this.musicLowShelf);
        if (this.dryGain) this.sourceNode.connect(this.dryGain);
        else this.sourceNode.connect(this.ctx.destination);
        console.log('[AudioEngine] MediaElementSource wired OK (dry+fx)');
      } catch (e) {
        console.warn('[AudioEngine] analyzeAudio:', e && e.message ? e.message : e);
        // fallback: нативное воспроизведение
        this._nativePlayback = true;
        if (this.sourceNode) {
          try {
            this.sourceNode.connect(this.analyser);
            this.sourceNode.connect(this.musicLowShelf);
            if (this.dryGain) this.sourceNode.connect(this.dryGain);
            else this.sourceNode.connect(this.ctx.destination);
            this._nativePlayback = false;
          } catch (e2) {}
        }
      }
    }

    /** Resume context + play media element (с ожиданием canplay) */
    async playMedia(audioElement) {
      if (!audioElement) return false;
      try {
        // На file:// context не обязателен для звука, но нужен для noise-layer
        try {
          if (!this.ctx) await this.init();
          if (this.ctx && this.ctx.state === 'suspended') await this.ctx.resume();
        } catch (e) {}

        this.analyzeAudio(audioElement);

        if (audioElement.readyState < 2) {
          await new Promise((resolve) => {
            const ok = () => { cleanup(); resolve(); };
            const err = () => { cleanup(); resolve(); };
            const cleanup = () => {
              audioElement.removeEventListener('canplay', ok);
              audioElement.removeEventListener('error', err);
            };
            audioElement.addEventListener('canplay', ok, { once: true });
            audioElement.addEventListener('error', err, { once: true });
            setTimeout(() => { cleanup(); resolve(); }, 4000);
          });
        }
        await audioElement.play();
        this.setNoiseLayerActive(true);
        console.log('[AudioEngine] playMedia OK', this._nativePlayback ? '(native)' : '(webaudio)', audioElement.src);
        return true;
      } catch (e) {
        console.error('[AudioEngine] playMedia failed', e);
        return false;
      }
    }

    getAudioFeatures() {
      // file:// native: MediaElementSource нет — синтетика, чтобы поле «дышало»
      if (this._nativePlayback && this.audioElement && !this.audioElement.paused) {
        const t = (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
        const el = this.audioElement;
        const prog = (el.duration && isFinite(el.duration)) ? (el.currentTime / el.duration) : 0;
        return {
          rms: 0.28 + 0.12 * Math.sin(t * 2.1) + 0.08 * Math.sin(t * 5.3),
          onsetRate: 1.2 + 0.8 * Math.max(0, Math.sin(t * 3.0)),
          bpm: 88 + 12 * Math.sin(t * 0.2),
          spectralCentroid: 0.35 + 0.15 * prog,
          spectralFlatness: 0.25
        };
      }
      if (!this.analyser || !this.audioElement || this.audioElement.paused) {
        return { rms: 0, onsetRate: 0, bpm: 60, spectralCentroid: 0, spectralFlatness: 0 };
      }
      this.analyser.getByteTimeDomainData(this.timeDomainArray);
      this.analyser.getByteFrequencyData(this.dataArray);

      let sum = 0;
      for (let i = 0; i < this.timeDomainArray.length; i++) {
        const val = (this.timeDomainArray[i] - 128) / 128;
        sum += val * val;
      }
      const rms = Math.sqrt(sum / this.timeDomainArray.length);

      const onset = Math.max(0, rms - this._prevRMS);
      this._prevRMS = rms;
      if (onset > 0.05) {
        const now = performance.now();
        if (now - this._lastOnsetTime > 200) {
          this._onsetHistory.push(now);
          this._lastOnsetTime = now;
        }
      }
      const cutoff = performance.now() - 2000;
      this._onsetHistory = this._onsetHistory.filter(t => t > cutoff);
      const onsetRate = this._onsetHistory.length / 2;

      if (this._onsetHistory.length > 3) {
        let intervals = 0;
        for (let i = 1; i < this._onsetHistory.length; i++) {
          intervals += this._onsetHistory[i] - this._onsetHistory[i - 1];
        }
        const avgInterval = intervals / (this._onsetHistory.length - 1);
        if (avgInterval > 0) this._bpmEstimate = 60000 / avgInterval;
      }
      this._bpmEstimate = Math.max(40, Math.min(180, this._bpmEstimate));

      let weightedSum = 0, sumMag = 0;
      const nyquist = this.ctx.sampleRate / 2;
      for (let i = 0; i < this.dataArray.length; i++) {
        const freq = (i / this.dataArray.length) * nyquist;
        const mag = this.dataArray[i];
        weightedSum += freq * mag;
        sumMag += mag;
      }
      const centroid = sumMag > 0 ? weightedSum / sumMag : 0;
      const normCentroid = Math.min(1, centroid / 8000);

      let logSum = 0, arithSum = 0, nonZeroCount = 0;
      for (let i = 0; i < this.dataArray.length; i++) {
        const mag = this.dataArray[i] / 255;
        if (mag > 0.0001) { logSum += Math.log(mag); nonZeroCount++; }
        arithSum += mag;
      }
      const geometricMean = nonZeroCount > 0 ? Math.exp(logSum / nonZeroCount) : 0;
      const arithmeticMean = arithSum / this.dataArray.length;
      const flatness = arithmeticMean > 0 ? geometricMean / arithmeticMean : 0;

      return {
        rms: rms,
        onsetRate: onsetRate,
        bpm: this._bpmEstimate,
        spectralCentroid: normCentroid,
        spectralFlatness: flatness
      };
    }

    _createPinkNoiseBuffer(durationSec) {
      const bufferSize = this.ctx.sampleRate * durationSec;
      const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
        data[i] *= 0.11;
        b6 = white * 0.115926;
      }
      return buffer;
    }
  }

  global.AudioEngine = AudioEngine;
})(typeof window !== 'undefined' ? window : this);
