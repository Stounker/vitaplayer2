/**
ViTANEURO — CalibrationTest
Пошаговая калибровка слуха с озвучкой и Web Audio тонами.
Порядок каждого шага: озвучка (await) → тестовый звук → кнопка.
*/
(function (global) {
  'use strict';

  const VOICE = 'assets/audio/voice/ru/';
  const VOICE_FILES = {
    welcome: VOICE + 'test_01_welcome1.mp3',
    headphones: VOICE + 'test_01_welcome1.mp3',
    stereo: VOICE + 'test_03_stereo_check1.mp3',
    high: VOICE + 'test_04_high_frequency1.mp3',
    calib: VOICE + 'test_05_calibration1.mp3',
    complete: VOICE + 'test_06_complete1.mp3',
    choose: VOICE + 'test_07_choose_mode1.mp3',
    guide: VOICE + 'test_08_player_guide.mp3'
  };

  class CalibrationTest {
    constructor(audioEngine, options) {
      this.audio = audioEngine;
      this.options = options || {};
      this.step = 0;
      this.totalSteps = 3;
      this.profile = {
        stereoOk: false,
        highFreqCutoff: null,
        calibDone: false,
        startedAt: null,
        finishedAt: null
      };
      this._drone = null;
      this._busy = false;
      this.els = {
        num: null, text: null, options: null, action: null,
        progress: null, dots: null, sub: null
      };
    }

    bindUI(els) {
      this.els = Object.assign(this.els, els || {});
      this._renderDots();
    }

    async start() {
      this.step = 0;
      this.profile.startedAt = Date.now();
      this._busy = false;
      await this.audio.init();
      // Intro voice is played during the intro screen; here we just set UI and proceed.
      this._setUI('Подготовка', 'Слушайте инструкции. Наденьте наушники.', null, true);
      await this._runStereoStep();
    }

    _renderDots() {
      const dots = this.els.dots;
      if (!dots) return;
      dots.innerHTML = '';
      for (let i = 0; i < this.totalSteps; i++) {
        const d = document.createElement('span');
        d.className = 'dot';
        if (i < this.step) d.classList.add('done');
        if (i === this.step) d.classList.add('current');
        dots.appendChild(d);
      }
      if (this.els.progress) {
        const pct = (this.step / this.totalSteps) * 100;
        this.els.progress.style.width = pct + '%';
      }
    }

    _setUI(num, text, actionLabel, actionDisabled) {
      if (this.els.num) this.els.num.textContent = num;
      if (this.els.text) this.els.text.textContent = text;
      if (this.els.action) {
        this.els.action.textContent = actionLabel || 'Далее';
        this.els.action.disabled = !!actionDisabled;
        this.els.action.onclick = null;
      }
      if (this.els.options) this.els.options.innerHTML = '';
      this._renderDots();
    }

    _bindAction(label, handler) {
      const btn = this.els.action;
      if (!btn) return;
      btn.textContent = label;
      btn.disabled = false;
      btn.onclick = function (e) {
        e.preventDefault();
        if (this._busy) return;
        handler();
      }.bind(this);
    }

    async _runStereoStep() {
      this.step = 0;
      this._renderDots();
      this._setUI('Шаг 1 из 3',
        'Вы услышите, как звук плавно перемещается из левого наушника в правый. Нажмите кнопку, когда почувствуете перемещение.',
        'Почувствовал перемещение', true);
      if (this.els.sub) this.els.sub.textContent = 'Проверка стерео';
      try { await this.audio.playVoice(VOICE_FILES.stereo); } catch (e) { console.warn(e); }
      this.audio.playStereoPan(15);
      const self = this;
      this._bindAction('Почувствовал перемещение', function () {
        self.profile.stereoOk = true;
        self.audio.stopAll();
        self._runHighFreqStep();
      });
    }

    async _runHighFreqStep() {
      this.step = 1;
      this._renderDots();
      this._setUI('Шаг 2 из 3',
        'Сейчас прозвучит тон, который будет становиться всё выше. Нажмите кнопку, когда перестанете его слышать.',
        'Перестал слышать', true);
      if (this.els.sub) this.els.sub.textContent = 'Высокие частоты';
      try { await this.audio.playVoice(VOICE_FILES.high); } catch (e) { console.warn(e); }
      const startT = performance.now();
      this.audio.playFrequencySweep(4000, 12000, 10);
      const self = this;
      this._bindAction('Перестал слышать', function () {
        const elapsed = (performance.now() - startT) / 1000;
        const t = Math.min(elapsed, 10) / 10;
        const freq = 4000 * Math.pow(12000 / 4000, t);
        self.profile.highFreqCutoff = Math.round(freq);
        self.audio.stopAll();
        self._runCalibStep();
      });
    }

    async _runCalibStep() {
      this.step = 2;
      this._renderDots();
      this._setUI('Шаг 3 из 3',
        'На фоне мягкого гула появится текстурный слой и бинауральный ритм. Слушайте спокойно, затем нажмите «Готово».',
        'Готово', true);
      if (this.els.sub) this.els.sub.textContent = 'Калибровка поля';
      try { await this.audio.playVoice(VOICE_FILES.calib); } catch (e) { console.warn(e); }

      const self = this;
      // Единый «слой калибровки»: ambient + pink noise + binaural (надёжнее, чем по отдельности)
      try {
        this._drone = await this.audio.playCalibrationBed({
          ambientUrl: 'assets/audio/ambient.mp3',
          ambientVol: 0.22,
          noiseVol: 0.06,
          beatVol: 0.03,
          leftFreq: 200,
          rightFreq: 210
        });
        console.log('[CalibrationTest] Step 3 calibration bed OK', !!this._drone);
      } catch (e) {
        console.error('[CalibrationTest] Step 3 bed failed', e);
        // запасной путь
        this._drone = await this.audio.playAmbientTrack('assets/audio/ambient.mp3', 0.22, true);
        this.audio.playPinkNoise(20);
        this.audio.playBinauralBeat(200, 210, 20);
      }

      // Кнопку «Готово» активируем сразу после старта слоя (не ждём 2с)
      this._bindAction('Готово', function () {
        self.profile.calibDone = true;
        if (self.audio.stopCalibrationBed) self.audio.stopCalibrationBed();
        self.audio.stopAll();
        self._drone = null;
        self._finish();
      });
    }

    async _finish() {
      this.step = 3;
      this._renderDots();
      if (this.els.progress) this.els.progress.style.width = '100%';
      this._setUI('Готово', 'Калибровка завершена. Сохраняем профиль…', '…', true);
      try { await this.audio.playVoice(VOICE_FILES.complete); } catch (e) {}
      this.saveProfile();
      if (typeof this.options.onComplete === 'function') {
        this.options.onComplete(this.profile);
      }
    }

    saveProfile() {
      this.profile.finishedAt = Date.now();
      const data = {
        version: 1,
        stereoOk: this.profile.stereoOk,
        highFreqCutoff: this.profile.highFreqCutoff,
        calibDone: this.profile.calibDone,
        startedAt: this.profile.startedAt,
        finishedAt: this.profile.finishedAt,
        durationMs: this.profile.finishedAt - this.profile.startedAt
      };
      try {
        localStorage.setItem('vitaneuro_profile', JSON.stringify(data));
        const hist = JSON.parse(localStorage.getItem('vitaneuro_history') || '[]');
        hist.unshift({
          type: 'calibration', at: data.finishedAt,
          highFreqCutoff: data.highFreqCutoff, stereoOk: data.stereoOk
        });
        localStorage.setItem('vitaneuro_history', JSON.stringify(hist.slice(0, 30)));
      } catch (e) { console.warn('Не удалось сохранить профиль', e); }
      return data;
    }

    static loadProfile() {
      try { return JSON.parse(localStorage.getItem('vitaneuro_profile') || 'null'); }
      catch (e) { return null; }
    }

    onComplete(cb) { this.options.onComplete = cb; }
  }

  global.CalibrationTest = CalibrationTest;
})(typeof window !== 'undefined' ? window : this);
