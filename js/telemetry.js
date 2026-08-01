/**
ViTANEURO · Telemetry
Сбор и экспорт метрик вектора состояния S(t) и аудиопризнаков.
Частота сэмплирования: 2 Гц (500 мс), чтобы не перегружать память и канал.
*/
(function (global) {
  'use strict';

  class Telemetry {
    constructor() {
      this.logs = [];
      this.lastRecordTime = 0;
      this.samplingInterval = 500; // 2 Гц (500 мс)
    }

    // Инициализация / сброс лога
    init() {
      this.logs = [];
      this.lastRecordTime = performance.now();
    }

    // Запись метрик с ограничением частоты (троттлинг до 2 Гц)
    record(state, audioFeatures, program, fps = 0, particles = 0) {
      const now = performance.now();
      
      // Если прошло меньше 500 мс, пропускаем кадр
      if (now - this.lastRecordTime < this.samplingInterval) {
        return; 
      }
      this.lastRecordTime = now;

      const entry = {
        t: Date.now(), // Абсолютное время
        program: program,
        state: {
          E: parseFloat(state.E.toFixed(3)),
          R: parseFloat(state.R.toFixed(3)),
          H: parseFloat(state.H.toFixed(3)),
          C: parseFloat(state.C.toFixed(3)),
          D: parseFloat(state.D.toFixed(3)),
          Phi: parseFloat(state.Phi.toFixed(3))
        },
        audio: {
          rms: parseFloat(audioFeatures.rms.toFixed(3)),
          onsetRate: parseFloat(audioFeatures.onsetRate.toFixed(2)),
          bpm: Math.round(audioFeatures.bpm),
          spectralCentroid: parseFloat(audioFeatures.spectralCentroid.toFixed(3)),
          spectralFlatness: parseFloat(audioFeatures.spectralFlatness.toFixed(3))
        },
        fps: Math.round(fps),
        particles: particles
      };

      this.logs.push(entry);
    }

    // Экспорт всего лога в JSON (для скачивания)
    exportLog() {
      return {
        version: '1.0',
        generatedAt: new Date().toISOString(),
        totalRecords: this.logs.length,
        data: this.logs
      };
    }

    // Получение последней записи (для быстрого доступа из UI)
    getLatest() {
      return this.logs.length > 0 ? this.logs[this.logs.length - 1] : null;
    }

    // Очистка истории
    clear() {
      this.logs = [];
    }
  }

  global.Telemetry = Telemetry;
})(typeof window !== 'undefined' ? window : this);
