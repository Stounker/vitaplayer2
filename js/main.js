/**
ViTANEURO · main.js
ИСПРАВЛЕНО: audioEngine вынесен в область модуля (let), чтобы initPlayer его видел.
ИСПРАВЛЕНО: visualizer.setAudioSource(...) — теперь фигура реально читает музыку.
ИСПРАВЛЕНО: ended у видео навешивается один раз, вкладки через класс active.
*/
(function (global) {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);

  let audioEngine = null; // модульная переменная — видна всем функциям

  function showScreen(num) {
    $$('.screen').forEach(s => s.classList.remove('active'));
    const target = $(`#screen-${num}`);
    if (target) {
      target.classList.add('active');
      target.querySelectorAll('.reveal').forEach(el => {
        el.style.animation = 'none';
        el.offsetHeight;
        el.style.animation = '';
      });
    }
  }

  function initThemeToggle() {
    const btn = $('#themeToggle');
    if (!btn) return;
    if (localStorage.getItem('vitaneuro_theme') === 'dark') {
      document.documentElement.classList.add('dark');
      const s = btn.querySelector('span:last-child'); if (s) s.textContent = 'Светлая';
    }
    btn.addEventListener('click', () => {
      document.documentElement.classList.toggle('dark');
      const isDark = document.documentElement.classList.contains('dark');
      const s = btn.querySelector('span:last-child'); if (s) s.textContent = isDark ? 'Светлая' : 'Тёмная';
      localStorage.setItem('vitaneuro_theme', isDark ? 'dark' : 'light');
    });
  }

  function initHomeButton() {
    const home = $('#homeBtn');
    if (!home) return;
    home.addEventListener('click', () => {
      try { sessionStorage.removeItem('vitaneuro_enter'); } catch (e) {}
      location.href = 'index.html';
    });
  }

  // Флаги потока: тест НЕ стартует сам при загрузке страницы
  let introStarted = false;
  let introPlayedEnough = false;
  let testStarted = false;

  function goToCalibration() {
    if (testStarted) return;
    testStarted = true;
    showScreen(2);
    startTest();
  }

  function initIntroVideo() {
    const video = $('#introVideo');
    const startBtn = $('#startCalibration');
    const zoomMarker = $('#zoomMarker');
    const reviewCaption = $('#reviewCaption');
    const reviewStatus = $('#reviewStatus');
    const videoFrame = $('#videoFrame');
    const skipBtn = $('#skipIntro');
    if (!startBtn) return;

    // Кнопка «Пропустить интро» — явный переход к тесту
    if (skipBtn) {
      skipBtn.addEventListener('click', () => {
        if (video) { try { video.pause(); } catch (e) {} }
        goToCalibration();
      });
    }

    if (video) {
      // ended — только если интро реально крутилось (не мгновенный fail)
      video.addEventListener('ended', () => {
        if (!introStarted) return;
        if (!introPlayedEnough && (video.currentTime || 0) < 1.5) {
          console.warn('[intro] video ended too early — не авто-старт теста');
          if (reviewStatus) reviewStatus.textContent = 'Интро не воспроизвелось. Нажмите «К калибровке» ниже.';
          if (skipBtn) { skipBtn.hidden = false; skipBtn.textContent = 'К калибровке'; }
          return;
        }
        setTimeout(() => goToCalibration(), 400);
      });

      video.addEventListener('timeupdate', () => {
        if ((video.currentTime || 0) >= 1.5) introPlayedEnough = true;
      });

      video.addEventListener('error', () => {
        console.warn('[intro] video error', video.error);
        if (reviewStatus) reviewStatus.textContent = 'Видео недоступно. Можно перейти к калибровке вручную.';
        if (skipBtn) { skipBtn.hidden = false; skipBtn.textContent = 'К калибровке'; }
      });
    }

    // Стартовый экран: только по кнопке «Начать калибровку»
    startBtn.addEventListener('click', async () => {
      if (introStarted) return;
      introStarted = true;
      introPlayedEnough = false;
      testStarted = false;

      if (!audioEngine) audioEngine = new AudioEngine();
      await audioEngine.init();
      try {
        audioEngine.preloadVoice('assets/audio/voice/ru/test_01_welcome1.mp3');
        audioEngine.preloadAmbient('assets/audio/ambient.mp3');
      } catch (e) { console.warn('Voice/ambient preload failed', e); }

      showScreen(1);
      if (skipBtn) { skipBtn.hidden = false; skipBtn.textContent = 'Пропустить интро'; }
      if (reviewStatus) reviewStatus.textContent = 'Воспроизведение интро…';

      if (video) {
        try {
          video.currentTime = 0;
          await video.play();
        } catch (e) {
          console.warn('Не удалось запустить видео', e);
          if (reviewStatus) reviewStatus.textContent = 'Видео не запустилось. Нажмите «К калибровке».';
          if (skipBtn) { skipBtn.hidden = false; skipBtn.textContent = 'К калибровке'; }
        }
      } else {
        // Нет video-элемента — не прыгаем в тест сами, ждём кнопку
        if (skipBtn) { skipBtn.hidden = false; skipBtn.textContent = 'К калибровке'; }
      }

      setTimeout(async () => {
        if (!introStarted || testStarted) return;
        try {
          await audioEngine.playVoice('assets/audio/voice/ru/test_01_welcome1.mp3');
        } catch (e) {
          console.warn('Ошибка воспроизведения озвучки интро', e);
        }
      }, 4000);

      setTimeout(() => {
        if (!introStarted || testStarted) return;
        if (videoFrame) videoFrame.classList.add('zooming');
        if (zoomMarker) { zoomMarker.style.left = '50%'; zoomMarker.style.top = '50%'; zoomMarker.classList.add('show'); }
        if (reviewCaption) reviewCaption.classList.add('show');
        if (reviewStatus) reviewStatus.textContent = 'Фокус на наушниках…';
      }, 20000);
    });
  }

  function startTest() {
    if (!audioEngine) audioEngine = new AudioEngine();
    const test = new CalibrationTest(audioEngine, {
      onComplete: (profile) => {
        console.log('Тест завершён', profile);
        setTimeout(() => {
          showScreen(3);
          audioEngine.playVoice('assets/audio/voice/ru/test_07_choose_mode1.mp3').catch(() => {});
        }, 1500);
      }
    });
    test.bindUI({
      num: $('#qNum'), text: $('#qText'), options: $('#options'),
      action: $('#testAction'), progress: $('#progressFill'),
      dots: $('#dots'), sub: $('#testSub')
    });
    test.start().catch(e => console.error('Ошибка теста', e));
  }

  function initProgramSelection() {
    const cards = $$('.program-card');
    const goToPlayerBtn = $('#goToPlayer');
    let selectedProgram = null;
    cards.forEach(card => {
      card.addEventListener('click', () => {
        cards.forEach(c => c.classList.remove('is-selected'));
        card.classList.add('is-selected');
        selectedProgram = card.dataset.program;
        if (goToPlayerBtn) goToPlayerBtn.disabled = false;
      });
    });
    if (goToPlayerBtn) {
      goToPlayerBtn.addEventListener('click', () => {
        if (selectedProgram) {
          localStorage.setItem('vitaneuro_program', selectedProgram);
          if (audioEngine) audioEngine.stopAll();
          showScreen(4);
          initPlayer(selectedProgram);
        }
      });
    }
  }

  // 3D-фигуры заменены нейро-полем; setShape оставлен для совместимости API
  function getShapeForProgram(program) {
    return { calm: 'field', focus: 'field', wake: 'field', flow: 'field' }[program] || 'field';
  }

  // Программный плейлист (файлы — английские id, title — для UI на русском)
  const PROGRAM_PLAYLIST = [
    { id: '01_dna_healing', file: 'assets/audio/muz/01_dna_healing.mp3', title: 'Исцеление ДНК' },
    { id: '02_concentration', file: 'assets/audio/muz/02_concentration.mp3', title: 'Концентрация' },
    { id: '03_meditation', file: 'assets/audio/muz/03_meditation.mp3', title: 'Медитация' },
    { id: '04_release_fear', file: 'assets/audio/muz/04_release_fear.mp3', title: 'Освобождение от страха' },
    { id: '05_relationships', file: 'assets/audio/muz/05_relationships.mp3', title: 'Отношения' },
    { id: '06_relaxation', file: 'assets/audio/muz/06_relaxation.mp3', title: 'Расслабление' },
    { id: '07_transformation', file: 'assets/audio/muz/07_transformation.mp3', title: 'Трансформация' }
  ];

  function initPlayer(program) {
    const canvas = $('#viz-canvas');
    const programSelect = $('#programSelect');
    const audioFile = $('#audioFile');
    const fileName = $('#fileName');
    const audioPlayer = $('#audioPlayer');
    const playlistList = $('#playlistList');
    const vizStage = $('#vizStage');
    const vizLogo = $('#vizLogo');
    const mediaOverlay = $('#mediaOverlay');
    const btnPlay = $('#btnPlay');
    const btnFs = $('#btnFs');
    const seekRange = $('#seekRange');
    const seekFill = $('#seekFill');
    const timeCur = $('#timeCur');
    const timeDur = $('#timeDur');
    const volRange = $('#volRange');
    const overlayTrackTitle = $('#overlayTrackTitle');

    const metricE = $('#metricE'), metricR = $('#metricR'), metricH = $('#metricH');
    const metricC = $('#metricC'), metricD = $('#metricD'), metricPhi = $('#metricPhi');
    const telemetryProgram = $('#telemetryProgram'), telemetryBPM = $('#telemetryBPM');
    const telemetryFPS = $('#telemetryFPS'), telemetryParticles = $('#telemetryParticles');
    const downloadLogBtn = $('#downloadLog'), sessionLog = $('#sessionLog');

    if (!canvas) return;

    if (!audioEngine) audioEngine = new AudioEngine();
    audioEngine.init().then(() => {
      audioEngine.setMusicProgram(program);
      const savedProfile = CalibrationTest.loadProfile();
      if (savedProfile) audioEngine.setMusicProfile(savedProfile);
    }).catch(() => {});
    // Play voice for player screen
    audioEngine.playVoice('assets/audio/voice/ru/test_08_player_guide.mp3').catch(() => {});

    const visualizer = new Visualizer(canvas);
    visualizer.setProgram(program);
    visualizer.setShape(getShapeForProgram(program));
    // КЛЮЧЕВАЯ СТРОКА: визуализатор сам берёт признаки каждый кадр
    visualizer.setAudioSource(() => audioEngine.getAudioFeatures());
    visualizer.start();

    const telemetry = new Telemetry();
    telemetry.init();

    let activeTrackId = null; // id из плейлиста или 'user-upload'
    let userObjectUrl = null;
    let logoTimerShow = null;
    let logoTimerHide = null;
    let controlsHideTimer = null;
    let seeking = false;
    let logoDoneForTrack = false; // логотип только один раз в начале трека

    function fmtTime(s) {
      s = Math.max(0, Math.floor(s || 0));
      const m = Math.floor(s / 60);
      const sec = s % 60;
      return m + ':' + String(sec).padStart(2, '0');
    }

    // Одна иконка на кнопку (не две сразу)
    const ICON_PLAY = '<path fill="currentColor" d="M8 5v14l11-7z"/>';
    const ICON_PAUSE = '<path fill="currentColor" d="M6 5h4v14H6zm8 0h4v14h-4z"/>';
    const ICON_EXPAND = '<path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5"/>';
    const ICON_COMPRESS = '<path d="M3 8h5V3M16 3v5h5M3 16h5v5M16 21v-5h5"/>';

    function setPlayingUI(playing) {
      if (!btnPlay) return;
      const svg = btnPlay.querySelector('#iconPlay') || btnPlay.querySelector('svg');
      if (svg) {
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.innerHTML = playing ? ICON_PAUSE : ICON_PLAY;
      }
      btnPlay.setAttribute('aria-label', playing ? 'Pause' : 'Play');
      btnPlay.title = playing ? 'Пауза' : 'Воспроизведение';
    }

    function setFullscreenUI(fs) {
      if (!btnFs) return;
      const svg = btnFs.querySelector('#iconFs') || btnFs.querySelector('svg');
      if (svg) {
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2');
        svg.innerHTML = fs ? ICON_COMPRESS : ICON_EXPAND;
      }
      btnFs.title = fs ? 'Свернуть экран' : 'На весь экран';
      btnFs.setAttribute('aria-label', fs ? 'Exit fullscreen' : 'Fullscreen');
      if (vizStage) vizStage.classList.toggle('is-fs', !!fs);
    }

    function isFullscreen() {
      const el = document.fullscreenElement || document.webkitFullscreenElement;
      return el === vizStage || !!(vizStage && vizStage.classList.contains('is-fs-fallback'));
    }

    async function toggleFullscreen() {
      if (!vizStage) return;
      try {
        if (!isFullscreen()) {
          if (vizStage.requestFullscreen) await vizStage.requestFullscreen();
          else if (vizStage.webkitRequestFullscreen) vizStage.webkitRequestFullscreen();
          else {
            // fallback CSS fullscreen
            vizStage.classList.add('is-fs-fallback');
            document.body.classList.add('fs-lock');
          }
          setFullscreenUI(true);
          if (visualizer && visualizer.resize) setTimeout(() => visualizer.resize(), 80);
        } else {
          if (document.fullscreenElement || document.webkitFullscreenElement) {
            if (document.exitFullscreen) await document.exitFullscreen();
            else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
          }
          vizStage.classList.remove('is-fs-fallback');
          document.body.classList.remove('fs-lock');
          setFullscreenUI(false);
          if (visualizer && visualizer.resize) setTimeout(() => visualizer.resize(), 80);
        }
      } catch (e) {
        console.warn('fullscreen', e);
      }
    }

    function bumpControls() {
      if (!vizStage) return;
      vizStage.classList.add('show-controls', 'touch-show');
      clearTimeout(controlsHideTimer);
      // Скрыть через 3с, если идёт воспроизведение (в т.ч. fullscreen)
      controlsHideTimer = setTimeout(() => {
        if (audioPlayer && !audioPlayer.paused) {
          vizStage.classList.remove('show-controls', 'touch-show');
        }
      }, 3000);
    }

    /**
     * Логотип только в начале трека: сразу показать, 4с на экране, скрыть.
     * Не вызывать при снятии с паузы.
     */
    function scheduleLogoOverlay() {
      if (!vizLogo) return;
      if (logoDoneForTrack) return; // уже показывали на этом треке
      logoDoneForTrack = true;
      clearTimeout(logoTimerShow);
      clearTimeout(logoTimerHide);
      vizLogo.classList.remove('show');
      // показать сразу (или микро-задержка для плавности)
      logoTimerShow = setTimeout(() => {
        vizLogo.classList.add('show');
        logoTimerHide = setTimeout(() => {
          vizLogo.classList.remove('show');
        }, 4000); // видимость 4 секунды
      }, 80);
    }

    function clearLogoOverlay() {
      clearTimeout(logoTimerShow);
      clearTimeout(logoTimerHide);
      if (vizLogo) vizLogo.classList.remove('show');
    }

    function resetLogoForNewTrack() {
      logoDoneForTrack = false;
      clearLogoOverlay();
    }

    function updateSeekUI() {
      if (!audioPlayer || seeking) return;
      const d = audioPlayer.duration || 0;
      const c = audioPlayer.currentTime || 0;
      const p = d > 0 ? c / d : 0;
      if (seekFill) seekFill.style.width = (p * 100) + '%';
      if (seekRange) seekRange.value = String(Math.round(p * 1000));
      if (timeCur) timeCur.textContent = fmtTime(c);
      if (timeDur) timeDur.textContent = d && isFinite(d) ? fmtTime(d) : '0:00';
    }

    function updateMetrics(state, audioFeatures, fps, particles) {
      if (metricE) metricE.textContent = state.E.toFixed(2);
      if (metricR) metricR.textContent = state.R.toFixed(2);
      if (metricH) metricH.textContent = state.H.toFixed(2);
      if (metricC) metricC.textContent = state.C.toFixed(2);
      if (metricD) metricD.textContent = state.D.toFixed(2);
      if (metricPhi) metricPhi.textContent = state.Phi.toFixed(2);
      if (telemetryProgram) telemetryProgram.textContent = program;
      if (telemetryBPM) telemetryBPM.textContent = audioFeatures.bpm ? Math.round(audioFeatures.bpm) : '—';
      if (telemetryFPS) telemetryFPS.textContent = Math.round(fps);
      if (telemetryParticles) telemetryParticles.textContent = particles;
    }

    function highlightPlaylist(id) {
      activeTrackId = id;
      if (!playlistList) return;
      playlistList.querySelectorAll('.playlist-item').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.id === id);
      });
    }

    /**
     * Плейлист:
     * - http(s): fetch → blob (надёжно с MediaElementSource)
     * - file://: fetch запрещён CORS — отдаём относительный путь, звук = нативный HTMLAudio
     */
    async function resolvePlayableUrl(src, trackId) {
      if (!src) return src;
      if (/^(blob:|data:)/i.test(src)) return src;
      if (trackId === 'user-upload') return src;

      // file:// — НЕ fetch (будет CORS / origin null)
      if (location.protocol === 'file:') {
        console.log('[main] file:// mode — direct path (native audio)', src);
        return src;
      }

      try {
        const url = new URL(src, window.location.href).href;
        const res = await fetch(url);
        if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + url);
        const blob = await res.blob();
        if (!blob || blob.size < 1000) throw new Error('empty blob ' + blob.size);
        if (userObjectUrl) {
          try { URL.revokeObjectURL(userObjectUrl); } catch (e) {}
        }
        userObjectUrl = URL.createObjectURL(blob);
        console.log('[main] playlist as blob', titleSafe(src), blob.size, blob.type || 'audio');
        return userObjectUrl;
      } catch (e) {
        console.warn('[main] fetch→blob failed, fallback path', src, e);
        return src;
      }
    }

    function titleSafe(s) {
      try { return String(s).split('/').pop(); } catch (e) { return s; }
    }

    async function loadTrack(src, title, trackId, autoplay) {
      if (!audioPlayer) return;

      if (fileName) fileName.textContent = title || '…';
      if (overlayTrackTitle) overlayTrackTitle.textContent = title || 'Трек';
      highlightPlaylist(trackId);
      addSessionLog('Трек: ' + title);
      console.log('[main] Track load:', title, src, trackId);
      resetLogoForNewTrack(); // новый трек → логотип снова разрешён один раз
      bumpControls();

      // Гарантируем AudioContext
      try {
        if (!audioEngine.ctx) await audioEngine.init();
        if (audioEngine.ctx && audioEngine.ctx.state === 'suspended') {
          await audioEngine.ctx.resume();
        }
      } catch (e) {
        console.warn('[main] audio init/resume', e);
      }

      // Программные треки → blob (тот же путь, что и «с компьютера»)
      let playUrl = src;
      if (trackId && trackId !== 'user-upload') {
        playUrl = await resolvePlayableUrl(src, trackId);
      } else if (trackId === 'user-upload') {
        // userObjectUrl уже выставлен снаружи
        playUrl = src;
      }

      try { audioPlayer.pause(); } catch (e) {}
      audioPlayer.removeAttribute('crossorigin'); // blob не требует CORS
      audioPlayer.src = playUrl;
      audioPlayer.load();
      if (fileName) fileName.textContent = title;

      audioEngine.analyzeAudio(audioPlayer);

      if (autoplay) {
        const ok = await audioEngine.playMedia(audioPlayer);
        if (!ok) {
          try {
            await audioPlayer.play();
            audioEngine.setNoiseLayerActive(true);
          } catch (e) {
            console.warn('play blocked', e);
            addSessionLog('Не удалось запустить — нажмите Play на плеере');
          }
        }
      }
    }

    function renderPlaylist() {
      if (!playlistList) return;
      if (!PROGRAM_PLAYLIST.length) {
        playlistList.innerHTML = '<div class="playlist-empty">Плейлист пуст</div>';
        return;
      }
      playlistList.innerHTML = PROGRAM_PLAYLIST.map((t, i) => (
        '<button type="button" class="playlist-item" data-id="' + t.id + '" data-src="' + t.file + '">' +
          '<span class="pl-num">' + (i + 1) + '</span>' +
          '<span class="pl-title">' + t.title + '</span>' +
          '<span class="pl-badge">▶</span>' +
        '</button>'
      )).join('');
      playlistList.querySelectorAll('.playlist-item').forEach(btn => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.id;
          const src = btn.dataset.src;
          const track = PROGRAM_PLAYLIST.find(t => t.id === id);
          loadTrack(src, track ? track.title : id, id, true);
        });
      });
    }

    renderPlaylist();

    if (programSelect) {
      programSelect.value = program;
      programSelect.addEventListener('change', (e) => {
        const newProgram = e.target.value;
        program = newProgram;
        visualizer.setProgram(newProgram);
        visualizer.setShape(getShapeForProgram(newProgram));
        if (audioEngine) audioEngine.setMusicProgram(newProgram);
        localStorage.setItem('vitaneuro_program', newProgram);
        addSessionLog('Смена программы: ' + newProgram);
      });
    }

    if (audioFile) {
      audioFile.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (file) {
          if (userObjectUrl) {
            try { URL.revokeObjectURL(userObjectUrl); } catch (err) {}
          }
          userObjectUrl = URL.createObjectURL(file);
          // user-upload: src уже blob — resolvePlayableUrl не трогает
          loadTrack(userObjectUrl, file.name.replace(/\.[^.]+$/, ''), 'user-upload', true);
        }
      });
    }

    // --- Кастомные media-controls + logo + fullscreen ---
    if (btnPlay && audioPlayer) {
      btnPlay.addEventListener('click', async (e) => {
        e.stopPropagation();
        bumpControls();
        try {
          if (audioEngine && !audioEngine.ctx) await audioEngine.init();
          if (audioEngine && audioEngine.ctx && audioEngine.ctx.state === 'suspended') {
            await audioEngine.ctx.resume();
          }
          if (audioPlayer.paused) {
            if (!audioPlayer.src) {
              addSessionLog('Сначала выберите трек');
              return;
            }
            audioEngine.analyzeAudio(audioPlayer);
            await audioPlayer.play();
          } else {
            audioPlayer.pause();
          }
        } catch (err) {
          console.warn('play/pause', err);
        }
      });
    }

    if (btnFs) {
      btnFs.addEventListener('click', (e) => {
        e.stopPropagation();
        bumpControls();
        toggleFullscreen();
      });
    }

    document.addEventListener('fullscreenchange', () => {
      setFullscreenUI(!!(document.fullscreenElement === vizStage));
      if (visualizer && visualizer.resize) setTimeout(() => visualizer.resize(), 60);
    });
    document.addEventListener('webkitfullscreenchange', () => {
      setFullscreenUI(!!(document.webkitFullscreenElement === vizStage));
      if (visualizer && visualizer.resize) setTimeout(() => visualizer.resize(), 60);
    });

    if (volRange && audioPlayer) {
      audioPlayer.volume = parseFloat(volRange.value) || 0.9;
      volRange.addEventListener('input', () => {
        audioPlayer.volume = parseFloat(volRange.value) || 0;
        bumpControls();
      });
    }

    if (seekRange && audioPlayer) {
      seekRange.addEventListener('pointerdown', () => { seeking = true; bumpControls(); });
      seekRange.addEventListener('input', () => {
        const d = audioPlayer.duration || 0;
        const p = (parseFloat(seekRange.value) || 0) / 1000;
        if (seekFill) seekFill.style.width = (p * 100) + '%';
        if (timeCur && d) timeCur.textContent = fmtTime(p * d);
      });
      const commitSeek = () => {
        const d = audioPlayer.duration || 0;
        const p = (parseFloat(seekRange.value) || 0) / 1000;
        if (d) audioPlayer.currentTime = p * d;
        seeking = false;
        bumpControls();
      };
      seekRange.addEventListener('pointerup', commitSeek);
      seekRange.addEventListener('change', commitSeek);
    }

    // Клик по сцене: play/pause (кроме клика по контролам)
    if (vizStage && audioPlayer) {
      vizStage.addEventListener('click', (e) => {
        if (e.target.closest('.media-overlay') || e.target.closest('.media-btn') || e.target.closest('input')) return;
        bumpControls();
        if (!audioPlayer.src) return;
        if (audioPlayer.paused) {
          audioEngine.analyzeAudio(audioPlayer);
          audioPlayer.play().catch(() => {});
        } else {
          audioPlayer.pause();
        }
      });
      // touch: показать контролы
      vizStage.addEventListener('pointermove', bumpControls);
      vizStage.addEventListener('touchstart', bumpControls, { passive: true });
    }

    if (audioPlayer) {
      audioPlayer.addEventListener('play', () => {
        if (audioEngine) {
          if (audioEngine.ctx && audioEngine.ctx.state === 'suspended') {
            audioEngine.ctx.resume().catch(() => {});
          }
          audioEngine.analyzeAudio(audioPlayer);
          audioEngine.setNoiseLayerActive(true);
        }
        setPlayingUI(true);
        // логотип только при первом play этого трека (не при снятии паузы)
        scheduleLogoOverlay();
        bumpControls(); // покажет и через 3с скроет, если играет
        addSessionLog('Воспроизведение начато');
      });
      audioPlayer.addEventListener('pause', () => {
        if (audioEngine) audioEngine.setNoiseLayerActive(false);
        setPlayingUI(false);
        // НЕ трогаем логотип-флаг; только прячем если ещё на экране
        // (не планируем заново при resume)
        if (vizStage) {
          vizStage.classList.add('show-controls', 'touch-show');
          clearTimeout(controlsHideTimer);
        }
        addSessionLog('Воспроизведение приостановлено');
      });
      audioPlayer.addEventListener('ended', () => {
        if (audioEngine) audioEngine.setNoiseLayerActive(false);
        setPlayingUI(false);
        clearLogoOverlay();
        // Авто-следующий из плейлиста (если не свой файл)
        if (activeTrackId && activeTrackId !== 'user-upload') {
          const idx = PROGRAM_PLAYLIST.findIndex(t => t.id === activeTrackId);
          if (idx >= 0 && idx < PROGRAM_PLAYLIST.length - 1) {
            const next = PROGRAM_PLAYLIST[idx + 1];
            loadTrack(next.file, next.title, next.id, true);
            return;
          }
        }
        addSessionLog('Трек закончился');
      });
      audioPlayer.addEventListener('timeupdate', updateSeekUI);
      audioPlayer.addEventListener('loadedmetadata', updateSeekUI);
      audioPlayer.addEventListener('durationchange', updateSeekUI);
    }

    setPlayingUI(false);
    setFullscreenUI(false);

    if (downloadLogBtn) {
      downloadLogBtn.addEventListener('click', () => {
        const log = telemetry.exportLog();
        const blob = new Blob([JSON.stringify(log, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = 'vitaneuro_session_' + Date.now() + '.json'; a.click();
        URL.revokeObjectURL(url);
        addSessionLog('Лог сессии скачан');
      });
    }

    $$('.viz-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        $$('.viz-tab').forEach(t => t.classList.remove('active'));
        $$('.tab-content').forEach(c => c.classList.remove('active'));
        tab.classList.add('active');
        const target = $('#tab-' + tab.dataset.tab);
        if (target) target.classList.add('active');
      });
    });

    function addSessionLog(message) {
      if (!sessionLog) return;
      const time = new Date().toLocaleTimeString('ru-RU');
      const entry = document.createElement('div');
      entry.style.cssText = 'padding: 8px 0; border-bottom: 1px solid var(--border-soft);';
      entry.innerHTML = '<span style="color: var(--muted-foreground); font-size: .85rem;">' + time + '</span> ' + message;
      if (sessionLog.querySelector('.hist-empty')) sessionLog.innerHTML = '';
      sessionLog.insertBefore(entry, sessionLog.firstChild);
    }

    // Телеметрия 2 Гц (отдельно от кадров анимации)
    setInterval(() => {
      const state = visualizer.getState();
      const audioFeatures = audioEngine.getAudioFeatures();
      const fps = visualizer.getFPS();
      const particles = visualizer.getParticleCount();
      updateMetrics(state, audioFeatures, fps, particles);
      telemetry.record(state, audioFeatures, program, fps, particles);
    }, 500);
  }

  function isPageReload() {
    try {
      const nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
      if (nav && nav.type) return nav.type === 'reload';
    } catch (e) {}
    try {
      // legacy
      if (performance.navigation) return performance.navigation.type === 1;
    } catch (e) {}
    return false;
  }

  function init() {
    // --- Навигация: главная = index.html ---
    // Перезагрузка player.html → всегда на главную (не в тест)
    if (isPageReload()) {
      try { sessionStorage.removeItem('vitaneuro_enter'); } catch (e) {}
      console.log('[nav] reload → index.html');
      location.replace('index.html');
      return;
    }

    // Прямой заход на player.html без кнопки с главной → на главную
    // (кроме явного входа: sessionStorage.vitaneuro_enter или ?mode=calibration с главной)
    let allowed = false;
    try {
      if (sessionStorage.getItem('vitaneuro_enter') === '1') allowed = true;
    } catch (e) {}
    try {
      const params = new URLSearchParams(location.search || '');
      if (params.get('mode') === 'calibration') {
        // одноразовый вход с index
        try { sessionStorage.setItem('vitaneuro_enter', '1'); } catch (e) {}
        allowed = true;
      }
    } catch (e) {}

    if (!allowed) {
      console.log('[nav] cold open player → index.html');
      location.replace('index.html');
      return;
    }

    // Сброс флагов потока: тест НЕ стартует сам
    introStarted = false;
    introPlayedEnough = false;
    testStarted = false;

    initThemeToggle();
    initHomeButton();
    initIntroVideo();
    initProgramSelection();

    // Только экран «Готовы начать?» — никогда не test/player при входе
    showScreen(0);
    // На всякий случай снимем active с остальных экранов
    $$('.screen').forEach(s => {
      if (s.id !== 'screen-0') s.classList.remove('active');
    });
    const s0 = $('#screen-0');
    if (s0) s0.classList.add('active');

    console.log('ViTANEURO initialized · screen 0 (ready)');
  }

  // bfcache: назад/вперёд не должны показывать «зависший» тест
  window.addEventListener('pageshow', (ev) => {
    if (ev.persisted) {
      try { sessionStorage.removeItem('vitaneuro_enter'); } catch (e) {}
      location.replace('index.html');
    }
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(typeof window !== 'undefined' ? window : this);
