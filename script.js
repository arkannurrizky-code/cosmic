/* =========================================================
   COSMIC DASHBOARD — Frontend personal productivity app
   Penyimpanan: LocalStorage + sinkronisasi cloud Supabase opsional
   Catatan: PIN frontend hanya pengunci lokal sederhana, bukan autentikasi server.
   ========================================================= */

(() => {
  'use strict';

  const STORAGE = {
    tasks: 'cosmic_tasks_v1',
    study: 'cosmic_study_v1',
    transactions: 'cosmic_transactions_v1',
    activities: 'cosmic_activities_v1',
    settings: 'cosmic_settings_v1',
    session: 'cosmic_logged_in',
    cloudConfig: 'cosmic_cloud_config_v1',
    localModifiedAt: 'cosmic_local_modified_at_v1',
    cloudLinkedUser: 'cosmic_cloud_linked_user_v1'
  };
  const DEFAULT_SETTINGS = {
    name: 'Pengguna', pin: '5758', theme: 'cosmic', dateFormat: 'long',
    budgets: { daily: 0, weekly: 0, monthly: 0 }
  };
  const CATEGORIES = ['Makanan', 'Transportasi', 'Pendidikan', 'Kebutuhan pribadi', 'Tabungan', 'Hiburan', 'Lainnya'];
  const PRIORITIES = ['Rendah', 'Sedang', 'Tinggi', 'Mendesak'];
  const STATUSES = ['Belum dikerjakan', 'Sedang dikerjakan', 'Selesai'];
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

  function readJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return fallback;
      const parsed = JSON.parse(raw);
      return parsed ?? fallback;
    } catch (error) {
      console.warn(`Data ${key} rusak dan diabaikan.`, error);
      return fallback;
    }
  }
  function readArray(key) {
    const value = readJSON(key, []);
    return Array.isArray(value) ? value : [];
  }
  let tasks = readArray(STORAGE.tasks);
  let studySessions = readArray(STORAGE.study);
  let transactions = readArray(STORAGE.transactions);
  let activities = readArray(STORAGE.activities);
  let settings = { ...DEFAULT_SETTINGS, ...readJSON(STORAGE.settings, {}) };
  settings.budgets = { ...DEFAULT_SETTINGS.budgets, ...(settings.budgets || {}) };
  let activePage = 'dashboard';
  let modalState = null;
  const chartInstances = {};
  let cloudConfig = readJSON(STORAGE.cloudConfig, {});
  let supabaseClient = null;
  let cloudUser = null;
  let cloudReady = false;
  let cloudSyncTimer = null;
  let cloudSyncBusy = false;
  let cloudSyncQueued = false;
  let applyingCloudSnapshot = false;

  function persist(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      if (!applyingCloudSnapshot && cloudReady && key !== STORAGE.cloudConfig) {
        localStorage.setItem(STORAGE.localModifiedAt, new Date().toISOString());
        scheduleCloudSync();
      }
      return true;
    } catch (error) {
      console.error('Gagal menyimpan data:', error);
      toast('Penyimpanan gagal. Periksa ruang LocalStorage browser.', true);
      return false;
    }
  }
  function saveTasks() { persist(STORAGE.tasks, tasks); }
  function saveStudy() { persist(STORAGE.study, studySessions); }
  function saveTransactions() { persist(STORAGE.transactions, transactions); }
  function saveActivities() { persist(STORAGE.activities, activities); }
  function saveSettings() { persist(STORAGE.settings, settings); }
  const uid = () => (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const pad = n => String(n).padStart(2, '0');
  function localDateString(date = new Date()) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }
  function parseLocalDate(value) {
    if (!value) return null;
    const [year, month, day] = String(value).split('-').map(Number);
    if (!year || !month || !day) return null;
    return new Date(year, month - 1, day, 0, 0, 0, 0);
  }
  function startOfDay(date = new Date()) { return new Date(date.getFullYear(), date.getMonth(), date.getDate()); }
  function addDays(date, days) { const result = new Date(date); result.setDate(result.getDate() + days); return result; }
  function startOfWeek(date = new Date()) {
    const d = startOfDay(date); const offset = (d.getDay() + 6) % 7;
    d.setDate(d.getDate() - offset); return d;
  }
  function startOfMonth(date = new Date()) { return new Date(date.getFullYear(), date.getMonth(), 1); }
  function formatDate(value, withYear = true) {
    const date = typeof value === 'string' ? parseLocalDate(value) : value;
    if (!date || Number.isNaN(date.getTime())) return '—';
    if (settings.dateFormat === 'short') return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}${withYear ? `/${date.getFullYear()}` : ''}`;
    return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) }).format(date);
  }
  function formatDateTime(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Waktu tidak diketahui';
    return `${formatDate(date, true)} · ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  function rupiah(value) {
    const number = Number(value) || 0;
    return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(number);
  }
  function shortRupiah(value) {
    const n = Number(value) || 0;
    if (Math.abs(n) >= 1_000_000) return `Rp${(n / 1_000_000).toFixed(1).replace('.', ',')} jt`;
    if (Math.abs(n) >= 1_000) return `Rp${(n / 1_000).toFixed(0)} rb`;
    return rupiah(n);
  }
  function hoursText(hours) { return `${(Number(hours) || 0).toFixed(1).replace('.', ',')} jam`; }
  function escapeHTML(value = '') {
    return String(value).replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
  }
  function toast(message, isError = false) {
    const region = $('#toastRegion');
    if (!region) return;
    const item = document.createElement('div'); item.className = `toast${isError ? ' error' : ''}`;
    item.textContent = message; region.appendChild(item);
    setTimeout(() => item.remove(), 3400);
  }
  function logActivity(action, detail, icon = '✦') {
    activities.unshift({ id: uid(), action, detail, icon, createdAt: new Date().toISOString() });
    activities = activities.slice(0, 500);
    saveActivities();
  }
  function confirmAction(message) { return window.confirm(message); }
  function getTaskDaysLeft(task) {
    const deadline = parseLocalDate(task.deadline);
    if (!deadline) return null;
    return Math.round((deadline.getTime() - startOfDay().getTime()) / 86400000);
  }
  function taskIsOpen(task) { return task.status !== 'Selesai'; }
  function priorityWeight(value) { return PRIORITIES.indexOf(value) + 1; }
  function sortTasks(list, mode = 'deadline-asc') {
    const copy = [...list];
    return copy.sort((a, b) => {
      if (mode === 'priority-desc') return priorityWeight(b.priority) - priorityWeight(a.priority) || String(a.deadline).localeCompare(String(b.deadline));
      if (mode === 'newest') return new Date(b.createdAt) - new Date(a.createdAt);
      if (mode === 'deadline-desc') return String(b.deadline).localeCompare(String(a.deadline));
      return String(a.deadline).localeCompare(String(b.deadline)) || priorityWeight(b.priority) - priorityWeight(a.priority);
    });
  }

  // ---------- Login and navigation ----------
  const motionReduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let revealObserver;
  function observeReveals() {
    if (motionReduced.matches || !('IntersectionObserver' in window)) return;
    if (!revealObserver) revealObserver = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          revealObserver.unobserve(entry.target);
        }
      });
    }, { threshold: 0.06 });
    $$('.page-section.active .glass-card, .page-section.active .stat-card, .page-section.active .page-heading, .page-section.active .toolbar, .page-section.active .section-subheading').forEach((el, i) => {
      if (el.classList.contains('reveal-ready')) return;
      el.style.setProperty('--reveal-delay', `${Math.min(i, 7) * 58}ms`);
      el.classList.add('reveal-ready'); revealObserver.observe(el);
    });
  }
  let loginInProgress = false;
  function launchDashboard() {
    if (loginInProgress) return;
    if (motionReduced.matches) { showApp(); return; }
    loginInProgress = true;
    const overlay = $('#cosmicTransition');
    overlay.classList.add('launching');
    setTimeout(() => { showApp(); }, 450);
    setTimeout(() => { overlay.classList.remove('launching'); loginInProgress = false; }, 950);
  }
  function showApp() {
    $('#loginScreen').classList.add('hidden');
    $('#appShell').classList.remove('hidden');
    applySettings(); renderAll(); startClock(); observeReveals();
  }
  function showLogin() {
    $('#loginScreen').classList.remove('hidden');
    $('#appShell').classList.add('hidden');
    $('#loginPin').value = ''; $('#loginError').textContent = '';
  }
  function applySettings() {
    document.body.classList.toggle('theme-midnight', settings.theme === 'midnight');
    $('#userAvatar').textContent = (settings.name || 'U').trim().charAt(0).toUpperCase() || 'U';
    $('#welcomeLine').textContent = `Selamat datang, ${settings.name || 'Pengguna'}. Pantau progres dan jaga ritme harianmu.`;
  }
  function navigate(page) {
    if (!$('#page-' + page)) return;
    activePage = page;
    $$('.page-section').forEach(section => section.classList.toggle('active', section.id === `page-${page}`));
    $$('.nav-link').forEach(link => link.classList.toggle('active', link.dataset.page === page));
    const current = $(`.nav-link[data-page="${page}"]`);
    $('#pageBreadcrumb').textContent = current ? current.textContent.trim() : 'Dashboard';
    $('#sidebar').classList.remove('open');
    renderPage(page);
    observeReveals();
  }
  function startClock() {
    const update = () => {
      const now = new Date();
      $('#currentDate').textContent = new Intl.DateTimeFormat('id-ID', { weekday: 'short', day: 'numeric', month: 'short' }).format(now);
      $('#currentTime').textContent = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
      $('#dashboardDate').textContent = new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(now);
    };
    update(); setInterval(update, 1000);
  }

  // ---------- Task calculations and rendering ----------
  function renderTaskFilters() {
    const subjectSelect = $('#taskSubjectFilter');
    const previous = subjectSelect.value;
    const subjects = [...new Set(tasks.map(task => task.subject).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id'));
    subjectSelect.innerHTML = '<option value="">Semua mata pelajaran</option>' + subjects.map(s => `<option value="${escapeHTML(s)}">${escapeHTML(s)}</option>`).join('');
    subjectSelect.value = subjects.includes(previous) ? previous : '';
  }
  function taskDeadlineLabel(task) {
    const days = getTaskDaysLeft(task);
    if (days === null) return { text: 'Deadline belum diatur', cls: '' };
    if (taskIsOpen(task) && days < 0) return { text: `Terlambat ${Math.abs(days)} hari`, cls: 'deadline-late' };
    if (days === 0) return { text: 'Deadline hari ini', cls: 'deadline-soon' };
    if (days === 1) return { text: '1 hari lagi', cls: 'deadline-soon' };
    return { text: `${days} hari lagi`, cls: days <= 2 ? 'deadline-soon' : '' };
  }
  function renderTasks() {
    renderTaskFilters();
    const query = $('#taskSearch').value.trim().toLowerCase();
    const subject = $('#taskSubjectFilter').value;
    const priority = $('#taskPriorityFilter').value;
    const status = $('#taskStatusFilter').value;
    const sort = $('#taskSort').value;
    const filtered = sortTasks(tasks.filter(task => {
      const haystack = `${task.subject} ${task.title} ${task.description || ''}`.toLowerCase();
      return (!query || haystack.includes(query)) && (!subject || task.subject === subject) && (!priority || task.priority === priority) && (!status || task.status === status);
    }), sort);
    $('#taskCountLabel').textContent = `${filtered.length} dari ${tasks.length} tugas`;
    const container = $('#taskList');
    if (!filtered.length) {
      container.innerHTML = `<div class="glass-card panel-card empty-state">${tasks.length ? 'Tidak ada tugas yang cocok dengan filter.' : 'Belum ada tugas. Klik “Tambah Tugas” untuk membuat tugas pertamamu.'}</div>`;
      return;
    }
    const renderTaskCard = task => {
      const deadline = taskDeadlineLabel(task);
      const overdue = taskIsOpen(task) && getTaskDaysLeft(task) < 0;
      const safeId = escapeHTML(task.id);
      return `<article class="task-card glass-card ${task.status === 'Selesai' ? 'completed' : ''}">
        <div class="task-card-top"><span class="subject-tag">${escapeHTML(task.subject)}</span><div class="task-tags"><span class="priority-tag priority-${task.priority.toLowerCase()}">${escapeHTML(task.priority)}</span></div></div>
        <h3>${escapeHTML(task.title)}</h3><p class="task-description">${escapeHTML(task.description || 'Tidak ada deskripsi.')}</p>
        <div class="task-meta"><span>▦ Diberikan: ${formatDate(task.givenDate)}</span><span class="${deadline.cls}">⚑ ${formatDate(task.deadline)} · ${deadline.text}</span></div>
        <div class="task-meta"><span>◷ ${escapeHTML(task.status)}</span>${overdue ? '<span class="deadline-late">Terlambat</span>' : ''}</div>
        <div class="task-card-actions"><label class="task-complete-control"><input type="checkbox" data-task-complete="${safeId}" ${task.status === 'Selesai' ? 'checked' : ''}/> Selesai</label><div class="task-action-group"><button class="mini-button" data-edit-task="${safeId}">Edit</button><button class="mini-button delete" data-delete-task="${safeId}">Hapus</button></div></div>
      </article>`;
    };
    const activeItems = filtered.filter(task => task.status !== 'Selesai');
    const completedItems = filtered.filter(task => task.status === 'Selesai');
    let html = '';
    if (activeItems.length) html += `<div class="task-group-label"><strong>Tugas aktif</strong><span>${activeItems.length} tugas</span></div>${activeItems.map(renderTaskCard).join('')}`;
    if (completedItems.length) html += `<div class="task-group-label completed-label"><strong>Tugas selesai</strong><span>${completedItems.length} tugas</span></div>${completedItems.map(renderTaskCard).join('')}`;
    container.innerHTML = html;
  }
  function renderUrgentTasks() {
    const urgent = sortTasks(tasks.filter(taskIsOpen), 'deadline-asc').slice(0, 4);
    const target = $('#urgentTaskList');
    if (!urgent.length) { target.className = 'compact-list empty-state'; target.textContent = 'Belum ada tugas yang perlu dikerjakan.'; return; }
    target.className = 'compact-list';
    target.innerHTML = urgent.map(task => {
      const d = taskDeadlineLabel(task);
      return `<div class="compact-item"><span class="compact-dot" style="background:${task.priority === 'Mendesak' ? 'var(--red)' : task.priority === 'Tinggi' ? 'var(--orange)' : 'var(--purple)'}"></span><div class="compact-item-main"><strong>${escapeHTML(task.title)}</strong><small>${escapeHTML(task.subject)} · ${escapeHTML(task.priority)}</small></div><span class="compact-side ${d.cls}">${d.text}</span></div>`;
    }).join('');
  }
  function saveTaskFromForm(formData) {
    const id = modalState?.id;
    const existing = tasks.find(item => item.id === id);
    const task = {
      id: existing?.id || uid(), subject: formData.get('subject').trim(), title: formData.get('title').trim(),
      description: formData.get('description').trim(), givenDate: formData.get('givenDate'), deadline: formData.get('deadline'),
      priority: formData.get('priority'), status: formData.get('status'), createdAt: existing?.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString()
    };
    if (!task.subject || !task.title || !task.givenDate || !task.deadline) return toast('Lengkapi mata pelajaran, judul, dan tanggal tugas.', true);
    if (task.deadline < task.givenDate) return toast('Deadline tidak boleh lebih awal dari tanggal diberikan.', true);
    if (existing) { tasks = tasks.map(item => item.id === id ? task : item); logActivity('Mengedit tugas', `${task.subject}: ${task.title}`, '✎'); toast('Tugas berhasil diperbarui.'); }
    else { tasks.unshift(task); logActivity('Menambahkan tugas', `${task.subject}: ${task.title}`, '＋'); toast('Tugas berhasil ditambahkan.'); }
    saveTasks(); closeModal(); renderAll();
  }
  function toggleTaskDone(id, checked) {
    const task = tasks.find(item => item.id === id); if (!task) return;
    task.status = checked ? 'Selesai' : 'Belum dikerjakan'; task.updatedAt = new Date().toISOString();
    logActivity(checked ? 'Menyelesaikan tugas' : 'Membuka kembali tugas', `${task.subject}: ${task.title}`, checked ? '✓' : '↺');
    saveTasks(); renderAll(); toast(checked ? 'Tugas ditandai selesai.' : 'Status tugas diperbarui.');
  }
  function deleteTask(id) {
    const task = tasks.find(item => item.id === id); if (!task) return;
    if (!confirmAction(`Hapus tugas “${task.title}”?`)) return;
    tasks = tasks.filter(item => item.id !== id); logActivity('Menghapus tugas', `${task.subject}: ${task.title}`, '⌫'); saveTasks(); renderAll(); toast('Tugas dihapus.');
  }

  // ---------- Study calculations and chart data ----------
  function getStudyDuration(session) { return Math.max(0, Number(session.durationMinutes) || 0) / 60; }
  function groupStudyByDate(list = studySessions) {
    const map = new Map();
    list.forEach(session => { map.set(session.date, (map.get(session.date) || 0) + getStudyDuration(session)); });
    return map;
  }
  function getStudyTotals() {
    const today = localDateString(); const weekStart = localDateString(startOfWeek()); const monthStart = localDateString(startOfMonth());
    const daily = studySessions.filter(s => s.date === today).reduce((sum, s) => sum + getStudyDuration(s), 0);
    const weekly = studySessions.filter(s => s.date >= weekStart && s.date <= today).reduce((sum, s) => sum + getStudyDuration(s), 0);
    const monthly = studySessions.filter(s => s.date >= monthStart && s.date <= today).reduce((sum, s) => sum + getStudyDuration(s), 0);
    const totalDays = new Set(studySessions.map(s => s.date)).size;
    const total = studySessions.reduce((sum, s) => sum + getStudyDuration(s), 0);
    return { daily, weekly, monthly, average: totalDays ? total / totalDays : 0, total, totalDays };
  }
  function studyCandleData(list = studySessions) {
    const groups = new Map();
    list.forEach(s => { if (!groups.has(s.date)) groups.set(s.date, []); groups.get(s.date).push(s); });
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-14).map(([date, sessions]) => {
      sessions.sort((a, b) => String(a.startTime).localeCompare(String(b.startTime)));
      const durations = sessions.map(getStudyDuration);
      return { label: formatDate(date, false), date, o: durations[0], h: Math.max(...durations), l: Math.min(...durations), c: durations[durations.length - 1] };
    });
  }
  function dateSeries(days, map) {
    const labels = [], values = [];
    for (let i = days - 1; i >= 0; i--) {
      const date = addDays(startOfDay(), -i); const key = localDateString(date);
      labels.push(new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short' }).format(date)); values.push(Number((map.get(key) || 0).toFixed(2)));
    }
    return { labels, values };
  }
  function weeklyStudySeries() {
    const map = groupStudyByDate(); const labels = [], values = [];
    for (let i = 7; i >= 0; i--) {
      const start = addDays(startOfWeek(), -7 * i); const end = addDays(start, 6); let sum = 0;
      for (let d = 0; d < 7; d++) sum += map.get(localDateString(addDays(start, d))) || 0;
      labels.push(`${pad(start.getDate())}/${pad(start.getMonth() + 1)}`); values.push(Number(sum.toFixed(2)));
    }
    return { labels, values };
  }
  function monthlyStudySeries() {
    const map = groupStudyByDate(); const labels = [], values = []; const now = new Date();
    for (let i = 5; i >= 0; i--) {
      const month = new Date(now.getFullYear(), now.getMonth() - i, 1); let sum = 0;
      studySessions.forEach(s => { const d = parseLocalDate(s.date); if (d && d.getFullYear() === month.getFullYear() && d.getMonth() === month.getMonth()) sum += getStudyDuration(s); });
      labels.push(new Intl.DateTimeFormat('id-ID', { month: 'short' }).format(month)); values.push(Number(sum.toFixed(2)));
    }
    return { labels, values };
  }
  function trendLabel() {
    const today = startOfDay(); const currentStart = addDays(today, -6); const previousStart = addDays(today, -13);
    let current = 0, previous = 0;
    studySessions.forEach(s => { const d = parseLocalDate(s.date); if (!d) return; if (d >= currentStart && d <= today) current += getStudyDuration(s); else if (d >= previousStart && d < currentStart) previous += getStudyDuration(s); });
    if (current === 0 && previous === 0) return { label: 'Belum tersedia', detail: 'Tambahkan sesi belajar untuk membaca tren.', value: 0 };
    if (previous === 0) return { label: 'Mulai terbentuk', detail: `${hoursText(current)} dalam 7 hari terakhir.`, value: 1 };
    const change = ((current - previous) / previous) * 100;
    if (change > 5) return { label: 'Meningkat ↗', detail: `Naik ${change.toFixed(0)}% dibanding 7 hari sebelumnya.`, value: 1 };
    if (change < -5) return { label: 'Menurun ↘', detail: `Turun ${Math.abs(change).toFixed(0)}% dibanding 7 hari sebelumnya.`, value: -1 };
    return { label: 'Relatif stabil', detail: `Perubahan ${change.toFixed(0)}% dibanding 7 hari sebelumnya.`, value: 0 };
  }
  function renderStudy() {
    const totals = getStudyTotals();
    $('#studyToday').textContent = hoursText(totals.daily); $('#studyWeek').textContent = hoursText(totals.weekly);
    $('#studyMonth').textContent = hoursText(totals.monthly); $('#studyAverage').textContent = hoursText(totals.average);
    const subjects = new Map();
    studySessions.forEach(s => subjects.set(s.subject, (subjects.get(s.subject) || 0) + getStudyDuration(s)));
    const top = [...subjects.entries()].sort((a, b) => b[1] - a[1])[0];
    $('#topSubject').textContent = top ? top[0] : 'Belum ada data';
    $('#topSubjectMeta').textContent = top ? `${hoursText(top[1])} dari seluruh sesi belajar.` : 'Catat sesi belajar pertamamu.';
    const trend = trendLabel(); $('#studyTrend').textContent = trend.label; $('#studyTrendMeta').textContent = trend.detail;
    renderStudyHistory(); renderStudyCharts();
  }
  function renderStudyHistory() {
    const body = $('#studyHistoryBody');
    const sorted = [...studySessions].sort((a, b) => `${b.date} ${b.startTime}`.localeCompare(`${a.date} ${a.startTime}`));
    $('#studyHistoryCount').textContent = `${sorted.length} sesi`;
    if (!sorted.length) { body.innerHTML = '<tr><td colspan="7" class="empty-state">Belum ada catatan belajar.</td></tr>'; return; }
    body.innerHTML = sorted.map(s => `<tr><td>${formatDate(s.date)}</td><td><strong>${escapeHTML(s.subject)}</strong></td><td>${escapeHTML(s.activity)}</td><td>${escapeHTML(s.startTime)}–${escapeHTML(s.endTime)}</td><td><strong>${hoursText(getStudyDuration(s))}</strong></td><td>${escapeHTML(s.notes || '—')}</td><td><div class="table-actions"><button class="mini-button" data-edit-study="${s.id}">Edit</button><button class="mini-button delete" data-delete-study="${s.id}">Hapus</button></div></td></tr>`).join('');
  }
  function studyChartOptions(yTitle = 'Jam') {
    return { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { backgroundColor: '#111a35', titleColor: '#eaf0ff', bodyColor: '#b9c6e7', borderColor: 'rgba(140,160,255,.2)', borderWidth: 1 } }, scales: { x: { grid: { display: false }, ticks: { color: '#8592b5', font: { size: 9 }, maxRotation: 0 }, border: { display: false } }, y: { beginAtZero: true, grid: { color: 'rgba(150,170,255,.09)' }, ticks: { color: '#8592b5', font: { size: 9 } }, border: { display: false }, title: { display: false, text: yTitle } } } };
  }
  function makeChart(id, config) {
    if (chartInstances[id]) { chartInstances[id].destroy(); delete chartInstances[id]; }
    const canvas = document.getElementById(id); if (!canvas || typeof Chart === 'undefined') return;
    chartInstances[id] = new Chart(canvas, config);
    return chartInstances[id];
  }
  function renderStudyCharts() {
    if (typeof Chart === 'undefined') return;
    const dailyDays = Number($('#studyDailyRange').value || 30); const daily = dateSeries(dailyDays, groupStudyByDate());
    makeChart('studyDailyChart', { type: 'bar', data: { labels: daily.labels, datasets: [{ data: daily.values, backgroundColor: 'rgba(104,133,255,.72)', borderRadius: 5, maxBarThickness: 16 }] }, options: studyChartOptions() });
    const weekly = weeklyStudySeries();
    makeChart('studyWeeklyChart', { type: 'bar', data: { labels: weekly.labels, datasets: [{ data: weekly.values, backgroundColor: 'rgba(75,218,222,.66)', borderRadius: 5, maxBarThickness: 23 }] }, options: studyChartOptions() });
    const monthly = monthlyStudySeries();
    makeChart('studyMonthlyChart', { type: 'line', data: { labels: monthly.labels, datasets: [{ data: monthly.values, borderColor: '#a87cff', backgroundColor: 'rgba(168,124,255,.13)', fill: true, tension: .35, pointRadius: 3, pointBackgroundColor: '#c7a8ff' }] }, options: studyChartOptions() });
    renderCandlestickChart('studyCandleChart', studyCandleData(), 'jam');
  }
  function saveStudyFromForm(data) {
    const id = modalState?.id; const existing = studySessions.find(item => item.id === id);
    const start = data.get('startTime'), end = data.get('endTime');
    if (!start || !end) return toast('Isi waktu mulai dan selesai.', true);
    const [sh, sm] = start.split(':').map(Number); const [eh, em] = end.split(':').map(Number);
    let minutes = (eh * 60 + em) - (sh * 60 + sm); if (minutes <= 0) minutes += 1440;
    if (minutes <= 0 || minutes > 1440) return toast('Durasi sesi harus lebih dari 0 dan maksimal 24 jam.', true);
    const session = { id: existing?.id || uid(), date: data.get('date'), subject: data.get('subject').trim(), activity: data.get('activity').trim(), startTime: start, endTime: end, durationMinutes: minutes, notes: data.get('notes').trim(), createdAt: existing?.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString() };
    if (!session.date || !session.subject || !session.activity) return toast('Lengkapi tanggal, mata pelajaran, dan nama kegiatan.', true);
    if (existing) { studySessions = studySessions.map(item => item.id === id ? session : item); logActivity('Mengedit aktivitas belajar', `${session.subject}: ${session.activity}`, '✎'); toast('Catatan belajar diperbarui.'); }
    else { studySessions.unshift(session); logActivity('Menambahkan aktivitas belajar', `${session.subject}: ${session.activity} (${hoursText(minutes / 60)})`, '◷'); toast('Sesi belajar berhasil dicatat.'); }
    saveStudy(); closeModal(); renderAll();
  }
  function deleteStudy(id) {
    const item = studySessions.find(s => s.id === id); if (!item) return;
    if (!confirmAction(`Hapus catatan belajar “${item.activity}”?`)) return;
    studySessions = studySessions.filter(s => s.id !== id); logActivity('Menghapus aktivitas belajar', `${item.subject}: ${item.activity}`, '⌫'); saveStudy(); renderAll(); toast('Catatan belajar dihapus.');
  }

  // ---------- Finance calculations and rendering ----------
  function transactionAmount(t) { return Math.max(0, Number(t.amount) || 0); }
  function signedAmount(t) { return t.type === 'Pemasukan' ? transactionAmount(t) : -transactionAmount(t); }
  function transactionSort(list = transactions) {
    return [...list].sort((a, b) => `${b.date} ${b.createdAt || ''}`.localeCompare(`${a.date} ${a.createdAt || ''}`));
  }
  function financeTotals() {
    let income = 0, expense = 0;
    transactions.forEach(t => { if (t.type === 'Pemasukan') income += transactionAmount(t); else expense += transactionAmount(t); });
    const today = localDateString(); const week = localDateString(startOfWeek()); const month = localDateString(startOfMonth());
    const expenseToday = transactions.filter(t => t.type === 'Pengeluaran' && t.date === today).reduce((s, t) => s + transactionAmount(t), 0);
    const expenseWeek = transactions.filter(t => t.type === 'Pengeluaran' && t.date >= week && t.date <= today).reduce((s, t) => s + transactionAmount(t), 0);
    const expenseMonth = transactions.filter(t => t.type === 'Pengeluaran' && t.date >= month && t.date <= today).reduce((s, t) => s + transactionAmount(t), 0);
    const firstDate = transactions.map(t => t.date).filter(Boolean).sort()[0];
    const dayCount = firstDate ? Math.max(1, Math.floor((startOfDay().getTime() - parseLocalDate(firstDate).getTime()) / 86400000) + 1) : 0;
    return { income, expense, balance: income - expense, expenseToday, expenseWeek, expenseMonth, averageExpense: dayCount ? expense / dayCount : 0 };
  }
  function expenseSumBetween(start, end) {
    return transactions.filter(t => t.type === 'Pengeluaran' && t.date >= localDateString(start) && t.date <= localDateString(end)).reduce((s, t) => s + transactionAmount(t), 0);
  }
  function budgetStatus(spent, budget) {
    if (!budget || budget <= 0) return { label: 'Belum diatur', ratio: 0, className: '' };
    const ratio = spent / budget;
    if (ratio > 1) return { label: 'Melewati anggaran', ratio, className: 'warning' };
    if (ratio >= .8) return { label: 'Mendekati batas', ratio, className: 'warning' };
    if (ratio <= .7) return { label: 'Hemat', ratio, className: '' };
    return { label: 'Normal', ratio, className: '' };
  }
  function financePeriodStats() {
    const now = startOfDay(); const weekStart = startOfWeek(); const lastWeekStart = addDays(weekStart, -7); const lastWeekEnd = addDays(weekStart, -1);
    const monthStart = startOfMonth(); const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1); const lastMonthEnd = addDays(monthStart, -1);
    return { thisWeek: expenseSumBetween(weekStart, now), lastWeek: expenseSumBetween(lastWeekStart, lastWeekEnd), thisMonth: expenseSumBetween(monthStart, now), lastMonth: expenseSumBetween(lastMonthStart, lastMonthEnd) };
  }
  function renderFinance() {
    const totals = financeTotals();
    $('#financeIncome').textContent = rupiah(totals.income); $('#financeExpense').textContent = rupiah(totals.expense);
    $('#financeBalance').textContent = rupiah(totals.balance); $('#expenseToday').textContent = rupiah(totals.expenseToday);
    $('#expenseAverage').textContent = `Rata-rata harian: ${rupiah(totals.averageExpense)}`;
    renderBudgets(); renderFinanceAnalysis(); renderTransactions(); renderFinanceCharts();
  }
  function getBudgetEntries() {
    const now = startOfDay();
    return [
      { key: 'daily', title: 'Harian', budget: Number(settings.budgets.daily) || 0, spent: expenseSumBetween(now, now) },
      { key: 'weekly', title: 'Mingguan', budget: Number(settings.budgets.weekly) || 0, spent: expenseSumBetween(startOfWeek(now), now) },
      { key: 'monthly', title: 'Bulanan', budget: Number(settings.budgets.monthly) || 0, spent: expenseSumBetween(startOfMonth(now), now) }
    ];
  }
  function renderBudgets() {
    const entries = getBudgetEntries();
    $('#budgetCards').innerHTML = entries.map(item => {
      const status = budgetStatus(item.spent, item.budget); const percent = item.budget ? Math.min(100, item.spent / item.budget * 100) : 0;
      return `<div class="budget-card"><div class="budget-card-top"><span>Anggaran ${item.title}</span><span class="budget-status ${status.className ? 'deadline-late' : ''}">${status.label}</span></div><strong>${rupiah(item.spent)}</strong><small>${item.budget ? `dari ${rupiah(item.budget)}` : 'Atur batas anggaran di Pengaturan'}</small><div class="progress-track" style="margin-top:10px"><div class="progress-fill ${status.className}" style="width:${percent}%"></div></div></div>`;
    }).join('');
    const daily = entries[0], weekly = entries[1], monthly = entries[2];
    const mini = [daily, weekly, monthly].filter(item => item.budget > 0).map(item => {
      const percent = Math.min(100, item.spent / item.budget * 100); const status = budgetStatus(item.spent, item.budget);
      return `<div class="budget-mini-row"><div class="budget-mini-label"><span>${item.title}</span><span>${Math.round(item.spent / item.budget * 100)}% · ${status.label}</span></div><div class="progress-track"><div class="progress-fill ${status.className}" style="width:${percent}%"></div></div></div>`;
    }).join('');
    $('#budgetMini').innerHTML = mini || '<p class="tiny muted">Anggaran belum diatur. Atur batas di menu Pengaturan.</p>';
    entries.forEach(item => { if (item.budget > 0 && item.spent / item.budget >= 1) { /* warning ditampilkan pada kartu anggaran */ } });
  }
  function renderFinanceAnalysis() {
    const expenses = transactions.filter(t => t.type === 'Pengeluaran');
    const byCategory = new Map(); const byDay = new Map();
    expenses.forEach(t => { byCategory.set(t.category, (byCategory.get(t.category) || 0) + transactionAmount(t)); byDay.set(t.date, (byDay.get(t.date) || 0) + transactionAmount(t)); });
    const highestCategory = [...byCategory.entries()].sort((a, b) => b[1] - a[1])[0];
    const highestDay = [...byDay.entries()].sort((a, b) => b[1] - a[1])[0];
    const totals = financeTotals(); const periods = financePeriodStats();
    const dailyBudget = Number(settings.budgets.daily) || 0; const dailyState = budgetStatus(totals.expenseToday, dailyBudget);
    const monthlyBudget = Number(settings.budgets.monthly) || 0; const monthlyState = budgetStatus(totals.expenseMonth, monthlyBudget);
    const items = [
      ['Pengeluaran hari ini', rupiah(totals.expenseToday)], ['Pengeluaran minggu ini', rupiah(totals.expenseWeek)], ['Pengeluaran bulan ini', rupiah(totals.expenseMonth)],
      ['Kategori terbesar', highestCategory ? `${highestCategory[0]} · ${rupiah(highestCategory[1])}` : 'Belum ada data'],
      ['Hari pengeluaran tertinggi', highestDay ? `${formatDate(highestDay[0])} · ${rupiah(highestDay[1])}` : 'Belum ada data'],
      ['Status anggaran harian', dailyBudget ? dailyState.label : 'Anggaran belum diatur'], ['Status anggaran bulanan', monthlyBudget ? monthlyState.label : 'Anggaran belum diatur']
    ];
    $('#spendingAnalysis').innerHTML = items.map(([label, value]) => `<div class="analysis-row"><span>${label}</span><strong>${escapeHTML(value)}</strong></div>`).join('');
    const compare = (current, previous) => {
      if (previous === 0) return current === 0 ? 'Tidak ada perubahan' : 'Belum ada data periode sebelumnya';
      const change = (current - previous) / previous * 100;
      return `${change > 0 ? 'Naik' : change < 0 ? 'Turun' : 'Tetap'} ${Math.abs(change).toFixed(1)}%`;
    };
    $('#periodComparison').innerHTML = [
      ['Minggu ini', rupiah(periods.thisWeek), compare(periods.thisWeek, periods.lastWeek)],
      ['Minggu sebelumnya', rupiah(periods.lastWeek), 'Periode pembanding'],
      ['Bulan ini', rupiah(periods.thisMonth), compare(periods.thisMonth, periods.lastMonth)],
      ['Bulan sebelumnya', rupiah(periods.lastMonth), 'Periode pembanding'],
      ['Penilaian anggaran bulanan', monthlyBudget ? monthlyState.label : 'Atur anggaran bulanan', monthlyBudget ? `${Math.round(periods.thisMonth / monthlyBudget * 100)}% dari batas` : 'Batas anggaran dibutuhkan']
    ].map(([label, value, meta]) => `<div class="comparison-row"><span>${label}<small style="display:block;color:#7280a4;margin-top:4px">${escapeHTML(meta)}</small></span><strong>${escapeHTML(value)}</strong></div>`).join('');
  }
  function renderTransactions() {
    const query = $('#transactionSearch').value.trim().toLowerCase(); const type = $('#transactionTypeFilter').value; const category = $('#transactionCategoryFilter').value;
    const from = $('#transactionFrom').value; const to = $('#transactionTo').value;
    const filtered = transactionSort(transactions).filter(t => {
      const text = `${t.name} ${t.category} ${t.description || ''}`.toLowerCase();
      return (!query || text.includes(query)) && (!type || t.type === type) && (!category || t.category === category) && (!from || t.date >= from) && (!to || t.date <= to);
    });
    $('#transactionCount').textContent = `${filtered.length} dari ${transactions.length} transaksi`;
    const body = $('#transactionTableBody');
    if (!filtered.length) { body.innerHTML = '<tr><td colspan="7" class="empty-state">Tidak ada transaksi yang cocok atau belum ada transaksi.</td></tr>'; return; }
    body.innerHTML = filtered.map(t => `<tr><td>${formatDate(t.date)}</td><td><strong>${escapeHTML(t.name)}</strong></td><td><span class="type-pill ${t.type === 'Pemasukan' ? 'type-income' : 'type-expense'}">${t.type}</span></td><td>${escapeHTML(t.category)}</td><td class="${t.type === 'Pemasukan' ? 'positive-text' : 'negative-text'}"><strong>${t.type === 'Pemasukan' ? '+' : '−'}${rupiah(transactionAmount(t))}</strong></td><td>${escapeHTML(t.description || '—')}</td><td><div class="table-actions"><button class="mini-button" data-edit-transaction="${t.id}">Edit</button><button class="mini-button delete" data-delete-transaction="${t.id}">Hapus</button></div></td></tr>`).join('');
  }
  function financeChartSeries(days) {
    const labels = [], income = [], expense = []; const today = startOfDay();
    for (let i = days - 1; i >= 0; i--) {
      const d = addDays(today, -i); const key = localDateString(d);
      const dayTx = transactions.filter(t => t.date === key);
      labels.push(new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short' }).format(d));
      income.push(dayTx.filter(t => t.type === 'Pemasukan').reduce((s, t) => s + transactionAmount(t), 0));
      expense.push(dayTx.filter(t => t.type === 'Pengeluaran').reduce((s, t) => s + transactionAmount(t), 0));
    }
    return { labels, income, expense };
  }
  function weeklyExpenseSeries(count = 8) {
    const labels = [], values = [];
    for (let i = count - 1; i >= 0; i--) {
      const start = addDays(startOfWeek(), -7 * i); const end = addDays(start, 6);
      labels.push(`${pad(start.getDate())}/${pad(start.getMonth() + 1)}`);
      values.push(expenseSumBetween(start, end));
    }
    return { labels, values };
  }
  function monthlyExpenseSeries(count = 6) {
    const labels = [], values = []; const now = new Date();
    for (let i = count - 1; i >= 0; i--) {
      const start = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const end = new Date(start.getFullYear(), start.getMonth() + 1, 0);
      labels.push(new Intl.DateTimeFormat('id-ID', { month: 'short', year: '2-digit' }).format(start));
      values.push(expenseSumBetween(start, end));
    }
    return { labels, values };
  }
  function renderExpenseBarChart(canvasId, series) {
    const base = studyChartOptions();
    makeChart(canvasId, { type: 'bar', data: { labels: series.labels, datasets: [{ label: 'Pengeluaran', data: series.values, backgroundColor: 'rgba(255,129,158,.72)', borderRadius: 5, maxBarThickness: 24 }] }, options: { ...base, plugins: { ...base.plugins, tooltip: { ...base.plugins.tooltip, callbacks: { label: ctx => `Pengeluaran: ${rupiah(ctx.raw)}` } } }, scales: { ...base.scales, y: { ...base.scales.y, ticks: { ...base.scales.y.ticks, callback: value => shortRupiah(value) } } } } });
  }

  function balanceTimeline(days = 30) {
    const today = startOfDay(); const first = addDays(today, -(days - 1));
    const before = transactions.filter(t => t.date < localDateString(first)).reduce((s, t) => s + signedAmount(t), 0);
    let balance = before; const labels = [], values = [];
    for (let i = 0; i < days; i++) {
      const date = addDays(first, i); const key = localDateString(date);
      transactions.filter(t => t.date === key).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))).forEach(t => balance += signedAmount(t));
      labels.push(new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short' }).format(date)); values.push(balance);
    }
    return { labels, values };
  }
  function financeCandleData() {
    const sorted = [...transactions].filter(t => t.date).sort((a, b) => `${a.date} ${a.createdAt || ''}`.localeCompare(`${b.date} ${b.createdAt || ''}`));
    const grouped = new Map(); let running = 0;
    sorted.forEach(t => {
      if (!grouped.has(t.date)) grouped.set(t.date, { date: t.date, o: running, h: running, l: running, c: running });
      const candle = grouped.get(t.date); running += signedAmount(t); candle.h = Math.max(candle.h, running); candle.l = Math.min(candle.l, running); candle.c = running;
    });
    return [...grouped.values()].slice(-14).map(c => ({ ...c, label: formatDate(c.date, false) }));
  }
  function renderFinanceCharts() {
    if (typeof Chart === 'undefined') return;
    const series = financeChartSeries(Number($('#financeTrendRange').value || 30));
    const base = studyChartOptions();
    renderExpenseBarChart('financeDailyExpenseChart', dateSeries(30, (() => { const map = new Map(); transactions.filter(t => t.type === 'Pengeluaran').forEach(t => map.set(t.date, (map.get(t.date) || 0) + transactionAmount(t))); return map; })()));
    renderExpenseBarChart('financeWeeklyExpenseChart', weeklyExpenseSeries());
    renderExpenseBarChart('financeMonthlyExpenseChart', monthlyExpenseSeries());
    makeChart('financeFlowChart', { type: 'line', data: { labels: series.labels, datasets: [
      { label: 'Pemasukan', data: series.income, borderColor: '#5de0b2', backgroundColor: 'rgba(93,224,178,.08)', tension: .3, fill: true, pointRadius: 1 },
      { label: 'Pengeluaran', data: series.expense, borderColor: '#ff819e', backgroundColor: 'rgba(255,129,158,.06)', tension: .3, fill: true, pointRadius: 1 }
    ] }, options: { ...base, plugins: { ...base.plugins, legend: { display: true, labels: { color: '#aab6d6', boxWidth: 8, font: { size: 9 } } } }, scales: { ...base.scales, y: { ...base.scales.y, ticks: { ...base.scales.y.ticks, callback: v => shortRupiah(v) } } } } });
    const categoryTotals = new Map(); transactions.filter(t => t.type === 'Pengeluaran').forEach(t => categoryTotals.set(t.category, (categoryTotals.get(t.category) || 0) + transactionAmount(t)));
    const cats = [...categoryTotals.entries()].sort((a, b) => b[1] - a[1]);
    makeChart('financeCategoryChart', { type: 'doughnut', data: { labels: cats.map(c => c[0]), datasets: [{ data: cats.map(c => c[1]), backgroundColor: ['#6c86ff','#a77cff','#4bd8dc','#e77cc7','#f5b66b','#6bdfb1','#8295b7'], borderColor: '#121a32', borderWidth: 3, hoverOffset: 6 }] }, options: { responsive: true, maintainAspectRatio: false, cutout: '65%', plugins: { legend: { position: 'bottom', labels: { color: '#aab6d6', boxWidth: 8, padding: 12, font: { size: 9 } } }, tooltip: { callbacks: { label: ctx => `${ctx.label}: ${rupiah(ctx.raw)}` } } } } });
    const balance = balanceTimeline(30);
    makeChart('financeBalanceChart', { type: 'line', data: { labels: balance.labels, datasets: [{ label: 'Saldo', data: balance.values, borderColor: '#8e9bff', backgroundColor: 'rgba(106,131,255,.15)', fill: true, tension: .28, pointRadius: 1 }] }, options: { ...base, plugins: { ...base.plugins, tooltip: { ...base.plugins.tooltip, callbacks: { label: ctx => `Saldo: ${rupiah(ctx.raw)}` } } }, scales: { ...base.scales, y: { ...base.scales.y, ticks: { ...base.scales.y.ticks, callback: v => shortRupiah(v) } } } } });
    renderCandlestickChart('financeCandleChart', financeCandleData(), 'saldo');
  }
  function renderCandlestickChart(canvasId, candles, unit) {
    if (typeof Chart === 'undefined') return;
    const values = candles.flatMap(c => [c.l, c.h]);
    const min = values.length ? Math.min(...values) : 0; const max = values.length ? Math.max(...values) : 1;
    const padding = Math.max((max - min) * .15, unit === 'saldo' ? Math.max(Math.abs(max) * .03, 1) : .1);
    const plugin = {
      id: `cosmicCandles_${canvasId}`,
      afterDatasetsDraw(chart) {
        if (!chart.$cosmicCandles?.length) return;
        const { ctx, chartArea, scales } = chart; if (!chartArea || !scales.x || !scales.y) return;
        ctx.save();
        const step = chart.$cosmicCandles.length > 1 ? Math.abs(scales.x.getPixelForValue(1) - scales.x.getPixelForValue(0)) : chartArea.width / 5;
        const bodyWidth = Math.max(5, Math.min(15, step * .42));
        chart.$cosmicCandles.forEach((c, i) => {
          const x = scales.x.getPixelForValue(i); const yHigh = scales.y.getPixelForValue(c.h); const yLow = scales.y.getPixelForValue(c.l);
          const yOpen = scales.y.getPixelForValue(c.o); const yClose = scales.y.getPixelForValue(c.c);
          const up = c.c >= c.o; const color = up ? '#5fe0b4' : '#ff819e';
          ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 1.6;
          ctx.beginPath(); ctx.moveTo(x, yHigh); ctx.lineTo(x, yLow); ctx.stroke();
          const top = Math.min(yOpen, yClose); const height = Math.max(2, Math.abs(yClose - yOpen));
          ctx.globalAlpha = .85; ctx.fillRect(x - bodyWidth / 2, top, bodyWidth, height); ctx.globalAlpha = 1;
        });
        ctx.restore();
      }
    };
    const labels = candles.map(c => c.label);
    const candleChart = makeChart(canvasId, { type: 'line', data: { labels, datasets: [] }, options: { responsive: true, maintainAspectRatio: false, animation: false, plugins: { legend: { display: false }, tooltip: { enabled: false } }, scales: { x: { grid: { display: false }, ticks: { color: '#8592b5', font: { size: 9 } }, border: { display: false } }, y: { min: min - padding, max: max + padding, grid: { color: 'rgba(150,170,255,.09)' }, ticks: { color: '#8592b5', font: { size: 9 }, callback: value => unit === 'saldo' ? shortRupiah(value) : `${Number(value).toFixed(1)}j` }, border: { display: false } } } }, plugins: [plugin] });
    if (candleChart) { candleChart.$cosmicCandles = candles; candleChart.update('none'); }
  }
  function saveTransactionFromForm(data) {
    const id = modalState?.id; const existing = transactions.find(item => item.id === id);
    const amount = Number(data.get('amount'));
    if (!Number.isFinite(amount) || amount <= 0) return toast('Nominal transaksi harus lebih besar dari 0.', true);
    const transaction = { id: existing?.id || uid(), name: data.get('name').trim(), type: data.get('type'), category: data.get('category'), amount: Math.round(amount), date: data.get('date'), description: data.get('description').trim(), createdAt: existing?.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString() };
    if (!transaction.name || !transaction.date) return toast('Lengkapi nama dan tanggal transaksi.', true);
    if (existing) { transactions = transactions.map(item => item.id === id ? transaction : item); logActivity('Mengedit transaksi', `${transaction.type}: ${transaction.name} · ${rupiah(amount)}`, '✎'); toast('Transaksi diperbarui.'); }
    else { transactions.unshift(transaction); logActivity(transaction.type === 'Pemasukan' ? 'Menambahkan pemasukan' : 'Menambahkan pengeluaran', `${transaction.name} · ${rupiah(amount)}`, transaction.type === 'Pemasukan' ? '↙' : '↗'); toast('Transaksi berhasil disimpan.'); }
    saveTransactions(); closeModal(); renderAll();
  }
  function deleteTransaction(id) {
    const t = transactions.find(item => item.id === id); if (!t) return;
    if (!confirmAction(`Hapus transaksi “${t.name}” senilai ${rupiah(t.amount)}?`)) return;
    transactions = transactions.filter(item => item.id !== id); logActivity('Menghapus transaksi', `${t.name} · ${rupiah(t.amount)}`, '⌫'); saveTransactions(); renderAll(); toast('Transaksi dihapus.');
  }

  // ---------- Dynamic forms ----------
  function openModal(title, type, id, markup) {
    modalState = { type, id: id || null };
    $('#modalTitle').textContent = title; $('#dynamicForm').innerHTML = markup;
    $('#modalBackdrop').classList.remove('hidden'); document.body.style.overflow = 'hidden';
    const first = $('#dynamicForm input, #dynamicForm select, #dynamicForm textarea'); if (first) first.focus();
  }
  function closeModal() { $('#modalBackdrop').classList.add('hidden'); $('#dynamicForm').innerHTML = ''; modalState = null; document.body.style.overflow = ''; }
  function openTaskModal(id = null) {
    const task = tasks.find(item => item.id === id);
    const value = (key, fallback = '') => escapeHTML(task?.[key] ?? fallback);
    const today = localDateString();
    openModal(task ? 'Edit Tugas' : 'Tambah Tugas', 'task', id, `
      <label>Mata pelajaran<input name="subject" maxlength="70" required placeholder="Contoh: Matematika" value="${value('subject')}" /></label>
      <label>Judul tugas<input name="title" maxlength="100" required placeholder="Contoh: Latihan persamaan" value="${value('title')}" /></label>
      <label class="field-full">Deskripsi tugas<textarea name="description" maxlength="1200" placeholder="Detail instruksi atau catatan tugas...">${value('description')}</textarea></label>
      <label>Tanggal diberikan<input name="givenDate" type="date" required value="${value('givenDate', today)}" /></label>
      <label>Deadline<input name="deadline" type="date" required min="${value('givenDate', today)}" value="${value('deadline', localDateString(addDays(new Date(), 1)))}" /></label>
      <label>Prioritas<select name="priority">${PRIORITIES.map(p => `<option ${value('priority', 'Sedang') === p ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
      <label>Status<select name="status">${STATUSES.map(s => `<option ${value('status', 'Belum dikerjakan') === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
      <div class="form-actions"><button type="button" class="btn btn-secondary" id="cancelModalBtn">Batal</button><button type="submit" class="btn btn-primary">Simpan Tugas</button></div>`);
  }
  function openStudyModal(id = null) {
    const session = studySessions.find(item => item.id === id);
    const value = (key, fallback = '') => escapeHTML(session?.[key] ?? fallback);
    const now = new Date(); const start = `${pad(now.getHours())}:${pad(now.getMinutes())}`; const endDate = new Date(now.getTime() + 60 * 60 * 1000); const end = `${pad(endDate.getHours())}:${pad(endDate.getMinutes())}`;
    openModal(session ? 'Edit Sesi Belajar' : 'Catat Aktivitas Belajar', 'study', id, `
      <label>Tanggal belajar<input name="date" type="date" required value="${value('date', localDateString())}" /></label>
      <label>Mata pelajaran<input name="subject" maxlength="70" required placeholder="Contoh: Pemrograman Web" value="${value('subject')}" /></label>
      <label class="field-full">Nama kegiatan<input name="activity" maxlength="100" required placeholder="Contoh: Latihan JavaScript" value="${value('activity')}" /></label>
      <label>Waktu mulai<input name="startTime" type="time" required value="${value('startTime', start)}" /></label>
      <label>Waktu selesai<input name="endTime" type="time" required value="${value('endTime', end)}" /></label>
      <label class="field-full">Catatan tambahan<textarea name="notes" maxlength="1000" placeholder="Apa yang dipelajari atau perlu diulang?">${value('notes')}</textarea></label>
      <p class="form-hint field-full">Durasi dihitung otomatis. Jika waktu selesai lebih awal dari waktu mulai, sistem menganggap sesi melewati tengah malam.</p>
      <div class="form-actions"><button type="button" class="btn btn-secondary" id="cancelModalBtn">Batal</button><button type="submit" class="btn btn-primary">Simpan Sesi</button></div>`);
  }
  function openTransactionModal(id = null) {
    const tx = transactions.find(item => item.id === id);
    const value = (key, fallback = '') => escapeHTML(tx?.[key] ?? fallback);
    openModal(tx ? 'Edit Transaksi' : 'Tambah Transaksi', 'transaction', id, `
      <label class="field-full">Nama transaksi<input name="name" maxlength="100" required placeholder="Contoh: Uang saku" value="${value('name')}" /></label>
      <label>Jenis transaksi<select name="type"><option ${value('type', 'Pengeluaran') === 'Pemasukan' ? 'selected' : ''}>Pemasukan</option><option ${value('type', 'Pengeluaran') === 'Pengeluaran' ? 'selected' : ''}>Pengeluaran</option></select></label>
      <label>Kategori<select name="category">${CATEGORIES.map(c => `<option ${value('category', 'Lainnya') === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
      <label>Nominal (Rp)<input name="amount" type="number" min="1" step="1" required placeholder="Contoh: 25000" value="${value('amount')}" /></label>
      <label>Tanggal transaksi<input name="date" type="date" required value="${value('date', localDateString())}" /></label>
      <label class="field-full">Deskripsi / catatan<textarea name="description" maxlength="1000" placeholder="Keterangan tambahan...">${value('description')}</textarea></label>
      <div class="form-actions"><button type="button" class="btn btn-secondary" id="cancelModalBtn">Batal</button><button type="submit" class="btn btn-primary">Simpan Transaksi</button></div>`);
  }

  // ---------- Dashboard / activity / settings ----------
  function renderDashboard() {
    const total = tasks.length; const done = tasks.filter(t => t.status === 'Selesai').length; const open = total - done;
    const due = tasks.filter(t => taskIsOpen(t) && getTaskDaysLeft(t) !== null && getTaskDaysLeft(t) >= 0 && getTaskDaysLeft(t) <= 2).length;
    const studyTotal = studySessions.reduce((s, item) => s + getStudyDuration(item), 0); const money = financeTotals();
    $('#statTotalTasks').textContent = total; $('#statOpenTasks').textContent = open; $('#statDoneTasks').textContent = done; $('#statDueTasks').textContent = due;
    $('#statStudyHours').textContent = hoursText(studyTotal); $('#studyStatCaption').textContent = `${studySessions.length} sesi belajar tercatat`;
    $('#statIncome').textContent = shortRupiah(money.income); $('#statExpense').textContent = shortRupiah(money.expense); $('#statBalance').textContent = shortRupiah(money.balance);
    renderUrgentTasks();
    const recent = [...studySessions].sort((a, b) => `${b.date} ${b.startTime}`.localeCompare(`${a.date} ${a.startTime}`))[0];
    $('#recentStudy').className = recent ? 'compact-list' : 'compact-list empty-state';
    $('#recentStudy').innerHTML = recent ? `<div class="compact-item"><span class="compact-dot"></span><div class="compact-item-main"><strong>${escapeHTML(recent.activity)}</strong><small>${escapeHTML(recent.subject)} · ${formatDate(recent.date)}</small></div><span class="compact-side">${hoursText(getStudyDuration(recent))}</span></div>` : 'Belum ada aktivitas belajar.';
    $('#financeSummary').innerHTML = `<div class="finance-line"><span>Pemasukan</span><strong class="positive">${rupiah(money.income)}</strong></div><div class="finance-line"><span>Pengeluaran</span><strong class="negative">${rupiah(money.expense)}</strong></div><div class="finance-line"><span>Saldo</span><strong>${rupiah(money.balance)}</strong></div>`;
    const trend = trendLabel(); $('#dashboardStudyInsight').textContent = `${trend.label}: ${trend.detail}`;
    if (typeof Chart !== 'undefined') {
      const series = dateSeries(7, groupStudyByDate());
      makeChart('dashboardStudyChart', { type: 'line', data: { labels: series.labels, datasets: [{ data: series.values, borderColor: '#69dfe5', backgroundColor: 'rgba(105,223,229,.12)', fill: true, tension: .4, pointRadius: 2, pointBackgroundColor: '#b1f8fa' }] }, options: { ...studyChartOptions(), plugins: { legend: { display: false }, tooltip: { backgroundColor: '#111a35', titleColor: '#eaf0ff', bodyColor: '#b9c6e7' } }, scales: { ...studyChartOptions().scales, x: { ...studyChartOptions().scales.x, ticks: { ...studyChartOptions().scales.x.ticks, maxTicksLimit: 7 } } } } });
    }
    const dailyBudget = Number(settings.budgets.daily) || 0; const spent = money.expenseToday;
    $('#budgetMini').innerHTML = dailyBudget ? `<div class="budget-mini-row"><div class="budget-mini-label"><span>Anggaran hari ini</span><span>${Math.round(spent / dailyBudget * 100)}% · ${budgetStatus(spent, dailyBudget).label}</span></div><div class="progress-track"><div class="progress-fill ${budgetStatus(spent, dailyBudget).className}" style="width:${Math.min(100, spent / dailyBudget * 100)}%"></div></div></div>` : '<p class="tiny muted">Anggaran belum diatur. Atur batas harian, mingguan, dan bulanan di Pengaturan.</p>';
  }
  function renderActivity() {
    $('#activityCount').textContent = `${activities.length} aktivitas`;
    const target = $('#activityTimeline');
    if (!activities.length) { target.innerHTML = '<div class="empty-state">Belum ada aktivitas yang tercatat. Aktivitas akan muncul otomatis saat kamu mengelola tugas, belajar, atau transaksi.</div>'; return; }
    target.innerHTML = activities.map(item => `<div class="timeline-item"><div class="timeline-marker">${escapeHTML(item.icon || '✦')}</div><div class="timeline-content"><strong>${escapeHTML(item.action)}</strong><p>${escapeHTML(item.detail)}</p><small>${formatDateTime(item.createdAt)}</small></div></div>`).join('');
  }
  function renderSettings() {
    $('#settingName').value = settings.name || ''; $('#settingTheme').value = settings.theme || 'cosmic'; $('#settingDateFormat').value = settings.dateFormat || 'long';
    $('#budgetDaily').value = settings.budgets.daily || ''; $('#budgetWeekly').value = settings.budgets.weekly || ''; $('#budgetMonthly').value = settings.budgets.monthly || '';
    $('#supabaseUrl').value = cloudConfig.url || ''; $('#supabaseAnonKey').value = cloudConfig.anonKey || '';
  }
  function renderAll() {
    applySettings(); renderDashboard();
    if (activePage === 'tasks') renderTasks();
    if (activePage === 'study') renderStudy();
    if (activePage === 'finance') renderFinance();
    if (activePage === 'activity') renderActivity();
    if (activePage === 'settings') renderSettings();
  }
  function renderPage(page) {
    if (page === 'dashboard') renderDashboard();
    if (page === 'tasks') renderTasks();
    if (page === 'study') renderStudy();
    if (page === 'finance') renderFinance();
    if (page === 'activity') renderActivity();
    if (page === 'settings') renderSettings();
  }

  // ---------- Supabase cloud synchronization ----------
  function setCloudStatus(message, state = 'info') {
    const node = $('#cloudStatus');
    if (!node) return;
    node.textContent = message;
    node.dataset.state = state;
  }

  function createSupabaseClient() {
    if (!cloudConfig.url || !cloudConfig.anonKey) {
      throw new Error('Isi Supabase Project URL dan publishable/anon key terlebih dahulu.');
    }
    if (!window.supabase || typeof window.supabase.createClient !== 'function') {
      throw new Error('Library Supabase belum termuat. Periksa koneksi internet lalu muat ulang halaman.');
    }
    if (!/^https:\/\//i.test(cloudConfig.url)) {
      throw new Error('Project URL harus diawali https://.');
    }
    if (!supabaseClient) {
      supabaseClient = window.supabase.createClient(cloudConfig.url.replace(/\/$/, ''), cloudConfig.anonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
      });
    }
    return supabaseClient;
  }

  function cloudSnapshot() {
    // PIN lokal sengaja tidak dikirim ke cloud.
    return {
      tasks,
      studySessions,
      transactions,
      activities,
      settings: {
        name: settings.name,
        theme: settings.theme,
        dateFormat: settings.dateFormat,
        budgets: { ...settings.budgets }
      }
    };
  }

  function hasLocalData() {
    return tasks.length > 0 || studySessions.length > 0 || transactions.length > 0 || activities.length > 0 ||
      settings.name !== DEFAULT_SETTINGS.name || settings.theme !== DEFAULT_SETTINGS.theme ||
      settings.dateFormat !== DEFAULT_SETTINGS.dateFormat || Number(settings.budgets.daily) > 0 ||
      Number(settings.budgets.weekly) > 0 || Number(settings.budgets.monthly) > 0;
  }

  function scheduleCloudSync() {
    if (!cloudReady || !cloudUser) return;
    clearTimeout(cloudSyncTimer);
    setCloudStatus('Ada perubahan lokal. Sinkronisasi otomatis dijadwalkan…', 'pending');
    cloudSyncTimer = setTimeout(() => syncCloudData(), 1000);
  }

  async function syncCloudData() {
    if (!cloudUser || !supabaseClient) {
      setCloudStatus('Masuk ke akun cloud terlebih dahulu.', 'warning');
      return;
    }
    if (!cloudReady) {
      await reconcileCloudData();
      return;
    }
    if (!navigator.onLine) {
      setCloudStatus('Offline. Perubahan tetap tersimpan di perangkat dan akan dicoba lagi saat online.', 'warning');
      return;
    }
    if (cloudSyncBusy) {
      cloudSyncQueued = true;
      return;
    }

    cloudSyncBusy = true;
    const writeTime = new Date().toISOString();
    try {
      const { error } = await supabaseClient
        .from('cosmic_user_data')
        .upsert({ user_id: cloudUser.id, payload: cloudSnapshot(), updated_at: writeTime }, { onConflict: 'user_id' });
      if (error) throw error;
      localStorage.setItem(STORAGE.localModifiedAt, writeTime);
      localStorage.setItem(STORAGE.cloudLinkedUser, cloudUser.id);
      setCloudStatus(`Tersinkron ke cloud · ${new Date(writeTime).toLocaleString('id-ID')}`, 'success');
    } catch (error) {
      console.error('Cloud sync gagal:', error);
      setCloudStatus(`Sinkronisasi gagal: ${error.message || 'Periksa konfigurasi database dan koneksi.'} Data lokal tetap aman di browser.`, 'error');
    } finally {
      cloudSyncBusy = false;
      if (cloudSyncQueued) {
        cloudSyncQueued = false;
        syncCloudData();
      }
    }
  }

  function applyCloudSnapshot(payload, updatedAt) {
    if (!payload || !Array.isArray(payload.tasks) || !Array.isArray(payload.studySessions) ||
        !Array.isArray(payload.transactions) || !Array.isArray(payload.activities) ||
        !payload.settings || typeof payload.settings !== 'object') {
      throw new Error('Format data cloud tidak sesuai. Data lokal tidak diubah.');
    }
    const localPin = settings.pin || DEFAULT_SETTINGS.pin;
    const normalized = normalizeBackup({ ...payload, settings: { ...payload.settings, pin: localPin } });
    applyingCloudSnapshot = true;
    try {
      tasks = normalized.tasks;
      studySessions = normalized.study;
      transactions = normalized.transactions;
      activities = normalized.activities;
      settings = { ...normalized.settings, pin: localPin };
      saveTasks(); saveStudy(); saveTransactions(); saveActivities(); saveSettings();
      const timestamp = updatedAt || new Date().toISOString();
      localStorage.setItem(STORAGE.localModifiedAt, timestamp);
      if (cloudUser) localStorage.setItem(STORAGE.cloudLinkedUser, cloudUser.id);
    } finally {
      applyingCloudSnapshot = false;
    }
    renderAll();
  }

  async function reconcileCloudData() {
    if (!cloudUser || !supabaseClient) return;
    setCloudStatus('Memeriksa data cloud…', 'pending');
    try {
      const { data, error } = await supabaseClient
        .from('cosmic_user_data')
        .select('payload, updated_at')
        .eq('user_id', cloudUser.id)
        .maybeSingle();
      if (error) throw error;

      if (!data) {
        cloudReady = true;
        await syncCloudData();
        return;
      }

      const linkedUser = localStorage.getItem(STORAGE.cloudLinkedUser);
      const localModified = Date.parse(localStorage.getItem(STORAGE.localModifiedAt) || '') || 0;
      const cloudModified = Date.parse(data.updated_at || '') || 0;

      if (linkedUser === cloudUser.id && localModified > cloudModified) {
        cloudReady = true;
        await syncCloudData();
        return;
      }

      if (linkedUser !== cloudUser.id && hasLocalData()) {
        const useCloud = confirmAction('Akun cloud sudah berisi data. Memuat data cloud akan mengganti data yang sedang tersimpan di browser ini. Ekspor JSON terlebih dahulu bila ingin menyimpan salinan lokal.\n\nMuat data cloud ke perangkat ini?');
        if (useCloud) {
          applyCloudSnapshot(data.payload, data.updated_at);
          cloudReady = true;
          setCloudStatus('Data cloud berhasil dimuat ke perangkat ini.', 'success');
          return;
        }
        const useLocal = confirmAction('Pilih OK untuk mengunggah seluruh data browser ini dan menggantikan data cloud. Pilih Batal untuk menunda sinkronisasi. Lanjutkan unggah data lokal?');
        if (useLocal) {
          cloudReady = true;
          await syncCloudData();
          return;
        }
        cloudReady = false;
        setCloudStatus('Akun sudah masuk, tetapi sinkronisasi ditunda karena data lokal dan cloud berbeda. Data belum diubah.', 'warning');
        return;
      }

      applyCloudSnapshot(data.payload, data.updated_at);
      cloudReady = true;
      setCloudStatus('Data cloud berhasil dimuat dan siap disinkronkan.', 'success');
    } catch (error) {
      cloudReady = false;
      console.error('Gagal memeriksa data cloud:', error);
      setCloudStatus(`Tidak dapat membaca cloud: ${error.message || 'Periksa tabel dan kebijakan database.'}`, 'error');
    }
  }

  async function saveCloudConfiguration(event) {
    event.preventDefault();
    const url = $('#supabaseUrl').value.trim();
    const anonKey = $('#supabaseAnonKey').value.trim();
    if (!url || !anonKey) return toast('Project URL dan anon key wajib diisi.', true);
    if (!/^https:\/\//i.test(url)) return toast('Project URL harus diawali https://.', true);
    try {
      if (supabaseClient) await supabaseClient.auth.signOut();
      cloudConfig = { url: url.replace(/\/$/, ''), anonKey };
      localStorage.setItem(STORAGE.cloudConfig, JSON.stringify(cloudConfig));
      supabaseClient = null;
      cloudUser = null;
      cloudReady = false;
      createSupabaseClient();
      setCloudStatus('Konfigurasi tersimpan. Masuk atau buat akun cloud untuk mulai sinkronisasi.', 'success');
      toast('Konfigurasi cloud berhasil disimpan.');
    } catch (error) {
      console.error(error);
      setCloudStatus(error.message || 'Konfigurasi cloud tidak valid.', 'error');
      toast(error.message || 'Gagal menyimpan konfigurasi cloud.', true);
    }
  }

  async function signUpCloud() {
    try {
      const client = createSupabaseClient();
      const email = $('#cloudEmail').value.trim();
      const password = $('#cloudPassword').value;
      if (!email || password.length < 8) throw new Error('Masukkan email dan password minimal 8 karakter.');
      setCloudStatus('Membuat akun cloud…', 'pending');
      const { data, error } = await client.auth.signUp({ email, password });
      if (error) throw error;
      if (!data.session || !data.user) {
        setCloudStatus('Akun berhasil dibuat. Periksa email untuk verifikasi, lalu masuk menggunakan formulir ini.', 'success');
        return;
      }
      cloudUser = data.user;
      await reconcileCloudData();
    } catch (error) {
      console.error(error);
      setCloudStatus(`Pembuatan akun gagal: ${error.message || 'Terjadi kesalahan.'}`, 'error');
    }
  }

  async function signInCloud() {
    try {
      const client = createSupabaseClient();
      const email = $('#cloudEmail').value.trim();
      const password = $('#cloudPassword').value;
      if (!email || !password) throw new Error('Masukkan email dan password akun cloud.');
      setCloudStatus('Menghubungkan akun cloud…', 'pending');
      const { data, error } = await client.auth.signInWithPassword({ email, password });
      if (error) throw error;
      cloudUser = data.user;
      await reconcileCloudData();
    } catch (error) {
      console.error(error);
      setCloudStatus(`Login cloud gagal: ${error.message || 'Periksa email dan password.'}`, 'error');
    }
  }

  async function signOutCloud() {
    try {
      if (supabaseClient) {
        const { error } = await supabaseClient.auth.signOut();
        if (error) throw error;
      }
      cloudUser = null;
      cloudReady = false;
      clearTimeout(cloudSyncTimer);
      setCloudStatus('Keluar dari akun cloud. Data lokal di perangkat ini tetap tersimpan.', 'info');
    } catch (error) {
      setCloudStatus(`Gagal keluar dari cloud: ${error.message || 'Terjadi kesalahan.'}`, 'error');
    }
  }

  async function initializeCloud() {
    if (!cloudConfig.url || !cloudConfig.anonKey) return;
    try {
      const client = createSupabaseClient();
      const { data, error } = await client.auth.getSession();
      if (error) throw error;
      if (data.session?.user) {
        cloudUser = data.session.user;
        await reconcileCloudData();
      } else {
        setCloudStatus('Konfigurasi tersimpan. Masuk ke akun cloud untuk sinkronisasi antarperangkat.', 'info');
      }
    } catch (error) {
      console.error('Inisialisasi cloud gagal:', error);
      setCloudStatus(`Cloud belum siap: ${error.message || 'Periksa konfigurasi.'}`, 'error');
    }
  }

  // ---------- Import / export ----------
  function downloadBlob(content, filename, type) {
    const blob = new Blob([content], { type }); const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
  }
  function exportJSON() {
    const backup = { app: 'COSMIC DASHBOARD', version: 1, exportedAt: new Date().toISOString(), tasks, studySessions, transactions, activities, settings };
    downloadBlob(JSON.stringify(backup, null, 2), `cosmic-dashboard-backup-${localDateString()}.json`, 'application/json'); toast('Cadangan JSON berhasil diekspor.');
  }
  function csvCell(value) { const text = String(value ?? ''); return `"${text.replace(/"/g, '""')}"`; }
  function exportCSV() {
    const lines = [['Tipe', 'Tanggal', 'Nama', 'Kategori/Mata Pelajaran', 'Status/Jenis', 'Nominal/Durasi', 'Catatan'].map(csvCell).join(',')];
    tasks.forEach(t => lines.push([ 'Tugas', t.deadline, t.title, t.subject, `${t.priority} / ${t.status}`, '', t.description ].map(csvCell).join(',')));
    studySessions.forEach(s => lines.push([ 'Belajar', s.date, s.activity, s.subject, `${s.startTime}-${s.endTime}`, `${s.durationMinutes} menit`, s.notes ].map(csvCell).join(',')));
    transactions.forEach(t => lines.push([ 'Keuangan', t.date, t.name, t.category, t.type, t.amount, t.description ].map(csvCell).join(',')));
    downloadBlob('\ufeff' + lines.join('\r\n'), `cosmic-dashboard-data-${localDateString()}.csv`, 'text/csv;charset=utf-8'); toast('Data CSV berhasil diekspor.');
  }
  function validBackup(data) {
    return data && typeof data === 'object' && Array.isArray(data.tasks) && Array.isArray(data.studySessions) && Array.isArray(data.transactions) && Array.isArray(data.activities) && data.settings && typeof data.settings === 'object';
  }
  function normalizeBackup(data) {
    const safeItems = (items, kind) => items.map(item => {
      const copy = { ...item, id: typeof item.id === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(item.id) ? item.id : uid() };
      if (kind === 'task') return { ...copy, subject: String(copy.subject || 'Umum'), title: String(copy.title || 'Tugas tanpa judul'), description: String(copy.description || ''), givenDate: String(copy.givenDate || localDateString()), deadline: String(copy.deadline || localDateString()), priority: PRIORITIES.includes(copy.priority) ? copy.priority : 'Sedang', status: STATUSES.includes(copy.status) ? copy.status : 'Belum dikerjakan' };
      if (kind === 'study') return { ...copy, date: String(copy.date || localDateString()), subject: String(copy.subject || 'Umum'), activity: String(copy.activity || 'Belajar'), startTime: String(copy.startTime || '00:00'), endTime: String(copy.endTime || '00:00'), durationMinutes: Math.max(0, Number(copy.durationMinutes) || 0), notes: String(copy.notes || '') };
      return { ...copy, name: String(copy.name || 'Transaksi'), type: copy.type === 'Pemasukan' ? 'Pemasukan' : 'Pengeluaran', category: CATEGORIES.includes(copy.category) ? copy.category : 'Lainnya', amount: Math.max(0, Number(copy.amount) || 0), date: String(copy.date || localDateString()), description: String(copy.description || '') };
    });
    const importedSettings = { ...DEFAULT_SETTINGS, ...data.settings };
    importedSettings.name = String(importedSettings.name || 'Pengguna').slice(0, 40);
    importedSettings.pin = String(importedSettings.pin || '5758').slice(0, 12);
    importedSettings.theme = importedSettings.theme === 'midnight' ? 'midnight' : 'cosmic';
    importedSettings.dateFormat = importedSettings.dateFormat === 'short' ? 'short' : 'long';
    importedSettings.budgets = { daily: Math.max(0, Number(data.settings.budgets?.daily) || 0), weekly: Math.max(0, Number(data.settings.budgets?.weekly) || 0), monthly: Math.max(0, Number(data.settings.budgets?.monthly) || 0) };
    return { tasks: safeItems(data.tasks, 'task'), study: safeItems(data.studySessions, 'study'), transactions: safeItems(data.transactions, 'transaction'), activities: data.activities.slice(0, 500).map(a => ({ id: uid(), action: String(a.action || 'Aktivitas'), detail: String(a.detail || ''), icon: String(a.icon || '✦'), createdAt: a.createdAt || new Date().toISOString() })), settings: importedSettings };
  }
  async function importJSON(file) {
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!validBackup(parsed)) throw new Error('Struktur file bukan cadangan COSMIC DASHBOARD yang valid.');
      if (!confirmAction('Impor akan mengganti seluruh data lokal dengan data dari file ini. Lanjutkan?')) return;
      const imported = normalizeBackup(parsed);
      tasks = imported.tasks; studySessions = imported.study; transactions = imported.transactions; activities = imported.activities; settings = imported.settings;
      saveTasks(); saveStudy(); saveTransactions(); saveActivities(); saveSettings(); renderAll(); toast('Data berhasil diimpor.');
    } catch (error) { console.error(error); toast(`Impor gagal: ${error.message || 'File tidak valid.'}`, true); }
    finally { $('#importJsonInput').value = ''; }
  }

  // ---------- Form handlers and event delegation ----------
  function bindEvents() {
    $('#loginForm').addEventListener('submit', event => {
      event.preventDefault(); const pin = $('#loginPin').value;
      if (pin === String(settings.pin || '5758')) { sessionStorage.setItem(STORAGE.session, 'true'); launchDashboard(); }
      else { $('#loginError').textContent = 'PIN tidak sesuai. Coba lagi.'; $('#loginPin').select(); }
    });
    $('#togglePin').addEventListener('click', () => {
      const field = $('#loginPin'); field.type = field.type === 'password' ? 'text' : 'password';
      $('#togglePin').setAttribute('aria-label', field.type === 'password' ? 'Tampilkan PIN' : 'Sembunyikan PIN');
    });
    $('#logoutBtn').addEventListener('click', () => { sessionStorage.removeItem(STORAGE.session); showLogin(); });
    $('#mobileMenuBtn').addEventListener('click', () => $('#sidebar').classList.toggle('open'));
    $$('.nav-link').forEach(link => link.addEventListener('click', () => navigate(link.dataset.page)));
    $$('[data-go]').forEach(button => button.addEventListener('click', () => navigate(button.dataset.go)));
    $('#addTaskBtn').addEventListener('click', () => openTaskModal());
    $('#addStudyBtn').addEventListener('click', () => openStudyModal());
    $('#addTransactionBtn').addEventListener('click', () => openTransactionModal());
    $('#closeModalBtn').addEventListener('click', closeModal);
    document.addEventListener('click', event => { if (event.target.closest('#cancelModalBtn')) closeModal(); });
    $('#modalBackdrop').addEventListener('click', event => { if (event.target === $('#modalBackdrop')) closeModal(); });
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && !$('#modalBackdrop').classList.contains('hidden')) closeModal(); });
    $('#dynamicForm').addEventListener('submit', event => {
      event.preventDefault(); const data = new FormData(event.currentTarget);
      if (modalState?.type === 'task') saveTaskFromForm(data);
      if (modalState?.type === 'study') saveStudyFromForm(data);
      if (modalState?.type === 'transaction') saveTransactionFromForm(data);
    });
    $('#taskList').addEventListener('click', event => {
      const edit = event.target.closest('[data-edit-task]'); const remove = event.target.closest('[data-delete-task]');
      if (edit) openTaskModal(edit.dataset.editTask); if (remove) deleteTask(remove.dataset.deleteTask);
    });
    $('#taskList').addEventListener('change', event => {
      const checkbox = event.target.closest('[data-task-complete]'); if (checkbox) toggleTaskDone(checkbox.dataset.taskComplete, checkbox.checked);
    });
    ['taskSearch', 'taskSubjectFilter', 'taskPriorityFilter', 'taskStatusFilter', 'taskSort'].forEach(id => {
      const el = document.getElementById(id); el.addEventListener(id === 'taskSearch' ? 'input' : 'change', renderTasks);
    });
    $('#studyHistoryBody').addEventListener('click', event => {
      const edit = event.target.closest('[data-edit-study]'); const remove = event.target.closest('[data-delete-study]');
      if (edit) openStudyModal(edit.dataset.editStudy); if (remove) deleteStudy(remove.dataset.deleteStudy);
    });
    $('#transactionTableBody').addEventListener('click', event => {
      const edit = event.target.closest('[data-edit-transaction]'); const remove = event.target.closest('[data-delete-transaction]');
      if (edit) openTransactionModal(edit.dataset.editTransaction); if (remove) deleteTransaction(remove.dataset.deleteTransaction);
    });
    ['transactionSearch', 'transactionTypeFilter', 'transactionCategoryFilter', 'transactionFrom', 'transactionTo'].forEach(id => {
      const el = document.getElementById(id); el.addEventListener(id === 'transactionSearch' ? 'input' : 'change', renderTransactions);
    });
    $('#studyDailyRange').addEventListener('change', renderStudyCharts);
    $('#financeTrendRange').addEventListener('change', renderFinanceCharts);

    $('#profileForm').addEventListener('submit', event => {
      event.preventDefault(); const name = $('#settingName').value.trim();
      if (!name) return toast('Nama pengguna tidak boleh kosong.', true);
      settings.name = name; settings.theme = $('#settingTheme').value; settings.dateFormat = $('#settingDateFormat').value;
      saveSettings(); applySettings(); renderAll(); toast('Profil berhasil disimpan.');
    });
    $('#budgetForm').addEventListener('submit', event => {
      event.preventDefault();
      const values = ['Daily', 'Weekly', 'Monthly'].map(k => Number($(`#budget${k}`).value) || 0);
      if (values.some(v => v < 0 || !Number.isFinite(v))) return toast('Nominal anggaran tidak valid.', true);
      settings.budgets = { daily: values[0], weekly: values[1], monthly: values[2] };
      saveSettings(); renderAll(); toast('Anggaran berhasil diperbarui.');
    });
    $('#pinForm').addEventListener('submit', event => {
      event.preventDefault(); const oldPin = $('#oldPin').value; const nextPin = $('#newPin').value; const confirmPin = $('#confirmPin').value;
      if (oldPin !== String(settings.pin)) return toast('PIN saat ini tidak benar.', true);
      if (!/^\d{4,12}$/.test(nextPin)) return toast('PIN baru harus berupa 4–12 digit angka.', true);
      if (nextPin !== confirmPin) return toast('Konfirmasi PIN tidak sama.', true);
      settings.pin = nextPin; saveSettings(); $('#pinForm').reset(); toast('PIN berhasil diperbarui. Ingat, PIN frontend bukan keamanan produksi.');
    });
    $('#exportJsonBtn').addEventListener('click', exportJSON); $('#exportCsvBtn').addEventListener('click', exportCSV);
    $('#importJsonInput').addEventListener('change', event => importJSON(event.target.files[0]));
    $('#deleteAllBtn').addEventListener('click', () => {
      if (!confirmAction('PERINGATAN: Semua data lokal dan pengaturan akan dihapus. Tindakan ini tidak dapat dibatalkan. Lanjutkan?')) return;
      tasks = []; studySessions = []; transactions = []; activities = []; settings = { ...DEFAULT_SETTINGS, budgets: { ...DEFAULT_SETTINGS.budgets } };
      saveTasks(); saveStudy(); saveTransactions(); saveActivities(); saveSettings(); renderAll(); toast('Seluruh data lokal telah dihapus.');
    });
    $('#clearActivityBtn').addEventListener('click', () => {
      if (!activities.length) return toast('Riwayat aktivitas sudah kosong.');
      if (!confirmAction('Hapus seluruh riwayat aktivitas? Data tugas, belajar, dan keuangan tidak ikut terhapus.')) return;
      activities = []; saveActivities(); renderActivity(); toast('Riwayat aktivitas dibersihkan.');
    });

    $('#cloudConfigForm').addEventListener('submit', saveCloudConfiguration);
    $('#cloudSignUpBtn').addEventListener('click', signUpCloud);
    $('#cloudSignInBtn').addEventListener('click', signInCloud);
    $('#cloudSignOutBtn').addEventListener('click', signOutCloud);
    $('#cloudSyncBtn').addEventListener('click', async () => {
      if (!cloudUser) return toast('Masuk ke akun cloud terlebih dahulu.', true);
      if (!cloudReady) return reconcileCloudData();
      await syncCloudData();
    });
    window.addEventListener('online', () => {
      if (cloudUser && cloudReady) syncCloudData();
    });
    window.addEventListener('offline', () => {
      if (cloudUser) setCloudStatus('Offline. Data baru tetap tersimpan lokal dan akan disinkronkan saat online.', 'warning');
    });
  }

  // ---------- Startup ----------
  function repairLoadedData() {
    // Memastikan record yang kurang lengkap tidak merusak tampilan.
    tasks = tasks.filter(item => item && typeof item === 'object').map(item => ({
      id: (typeof item.id === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(item.id)) ? item.id : uid(), subject: String(item.subject || 'Umum'), title: String(item.title || 'Tugas tanpa judul'), description: String(item.description || ''),
      givenDate: item.givenDate || item.deadline || localDateString(), deadline: item.deadline || localDateString(), priority: PRIORITIES.includes(item.priority) ? item.priority : 'Sedang',
      status: STATUSES.includes(item.status) ? item.status : 'Belum dikerjakan', createdAt: item.createdAt || new Date().toISOString()
    }));
    studySessions = studySessions.filter(item => item && typeof item === 'object').map(item => ({
      id: (typeof item.id === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(item.id)) ? item.id : uid(), date: item.date || localDateString(), subject: String(item.subject || 'Umum'), activity: String(item.activity || 'Belajar'),
      startTime: item.startTime || '00:00', endTime: item.endTime || '00:00', durationMinutes: Math.max(0, Number(item.durationMinutes) || 0), notes: String(item.notes || ''), createdAt: item.createdAt || new Date().toISOString()
    }));
    transactions = transactions.filter(item => item && typeof item === 'object').map(item => ({
      id: (typeof item.id === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(item.id)) ? item.id : uid(), name: String(item.name || 'Transaksi'), type: item.type === 'Pemasukan' ? 'Pemasukan' : 'Pengeluaran', category: CATEGORIES.includes(item.category) ? item.category : 'Lainnya',
      amount: Math.max(0, Number(item.amount) || 0), date: item.date || localDateString(), description: String(item.description || ''), createdAt: item.createdAt || new Date().toISOString()
    }));
    activities = activities.filter(item => item && typeof item === 'object');
    // Tulis kembali bentuk data yang sudah dinormalisasi.
    saveTasks(); saveStudy(); saveTransactions(); saveActivities(); saveSettings();
  }

  // Background parallax: the observatory sky follows the scroll more slowly
  // than the document, creating depth without moving the foreground content.
  function setupParallax() {
    const layers = $$('.parallax-layer[data-parallax]');
    if (!layers.length || motionReduced.matches) return;
    let framePending = false;
    const paint = () => {
      const scrollTop = window.scrollY || document.documentElement.scrollTop || 0;
      layers.forEach(layer => {
        const speed = Math.max(0, Math.min(0.45, Number(layer.dataset.parallax) || 0.12));
        const offset = scrollTop * speed;
        layer.style.transform = `translate3d(0, ${offset.toFixed(2)}px, 0)`;
      });
      framePending = false;
    };
    const schedulePaint = () => {
      if (framePending) return;
      framePending = true;
      window.requestAnimationFrame(paint);
    };
    window.addEventListener('scroll', schedulePaint, { passive: true });
    window.addEventListener('resize', schedulePaint, { passive: true });
    paint();
  }
  setupParallax();

  // Pointer light follows the surface without intercepting clicks.
  if (window.matchMedia('(pointer: fine)').matches && !motionReduced.matches) {
    document.addEventListener('pointermove', event => {
      const card = event.target.closest('.glass-card');
      if (!card) return;
      const rect = card.getBoundingClientRect();
      card.style.setProperty('--light-x', `${event.clientX - rect.left}px`);
      card.style.setProperty('--light-y', `${event.clientY - rect.top}px`);
    }, { passive: true });
  }
  repairLoadedData();
  bindEvents();
  if (sessionStorage.getItem(STORAGE.session) === 'true') showApp(); else showLogin();
  initializeCloud();
})();
