'use strict';

(function () {
  const DEMO_VALID_TOKEN = 'mesh403-local-demo-token';
  const slides = Array.from(document.querySelectorAll('.slide'));
  const totalSlides = slides.length;
  let currentIndex = 0;

  const BLUEPRINT_GUIDES = {
    'networkpolicy-zero-trust.yaml':
      'How to explain: First we enforce Restricted Pod Security on the namespace. Next we block all pod-to-pod traffic by default, then only open the exact ports needed for NGINX -> Gateway -> Redis and DNS.',
    'deployment-governance.yaml':
      'How to explain: This Deployment runs as non-root (UID 10001) with a read-only filesystem and all Linux capabilities dropped. It includes health probes, a PodDisruptionBudget for zero downtime, a preStop sleep for safe shutdown, and ExternalSecrets so no passwords live in Git.',
    'argocd-application.yaml':
      'How to explain: This is pull-based GitOps. ArgoCD watches our Git repo and automatically syncs Kubernetes. With prune and selfHeal enabled, any manual change in the cluster is fixed automatically.',
    'main.tf':
      'How to explain: This Terraform config uses remote S3 state with encryption and state locking so teammates do not overwrite each other. It creates an immutable AWS ECR repo with KMS encryption and auto-scanning on push.',
    'github-actions-ssdlc.yml':
      'How to explain: Every action is pinned to a full commit SHA for supply-chain safety. It runs Gitleaks for secrets, Checkov for Kubernetes/Terraform rules, builds the Docker image, and runs Trivy (warning on dev, blocking on main).',
  };

  const progressFill = document.getElementById('progressFill');
  const btnPrev = document.getElementById('btnPrev');
  const btnNext = document.getElementById('btnNext');
  const btnTheme = document.getElementById('btnTheme');
  const btnNotes = document.getElementById('btnNotes');
  const btnCloseNotes = document.getElementById('btnCloseNotes');
  const notesDrawer = document.getElementById('notesDrawer');
  const notesText = document.getElementById('notesText');

  const btnOverview = document.getElementById('btnOverview');
  const btnCloseOverview = document.getElementById('btnCloseOverview');
  const overviewModal = document.getElementById('overviewModal');
  const overviewList = document.getElementById('overviewList');

  // Slide 6 Live Demo elements
  const domainSelect = document.getElementById('domainSelect');
  const datasetInput = document.getElementById('datasetInput');
  const btnAllow = document.getElementById('btnAllow');
  const btnDeny = document.getElementById('btnDeny');
  const btnBurst = document.getElementById('btnBurst');
  const btnRefresh = document.getElementById('btnRefresh');
  const statAllow = document.getElementById('statAllow');
  const statDeny = document.getElementById('statDeny');
  const statWorker = document.getElementById('statWorker');
  const demoStatus = document.getElementById('demoStatus');
  const eventFeed = document.getElementById('eventFeed');

  // Slide 7 Code Viewer elements
  const tabButtons = Array.from(document.querySelectorAll('.tab-btn'));
  const codeFileName = document.getElementById('codeFileName');
  const codeExplain = document.getElementById('codeExplain');
  const codeContent = document.getElementById('codeContent');
  const btnCopyCode = document.getElementById('btnCopyCode');
  let currentCodeText = '';
  let pollIntervalId = null;

  function renderSlide(index) {
    currentIndex = Math.max(0, Math.min(totalSlides - 1, index));
    slides.forEach((slide, idx) => {
      slide.classList.toggle('is-active', idx === currentIndex);
    });

    const pct = ((currentIndex + 1) / totalSlides) * 100;
    progressFill.style.width = `${pct}%`;

    btnPrev.disabled = currentIndex === 0;
    btnNext.disabled = currentIndex === totalSlides - 1;
    notesText.textContent = slides[currentIndex].dataset.notes || '';

    renderOverviewList();

    if (currentIndex === 5) {
      fetchLiveEvents();
      startPolling();
    } else {
      stopPolling();
    }

    if (currentIndex === 6 && !currentCodeText) {
      loadBlueprint('networkpolicy-zero-trust.yaml');
    }
  }

  function renderOverviewList() {
    overviewList.innerHTML = '';
    slides.forEach((slide, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `overview-item${idx === currentIndex ? ' is-current' : ''}`;
      const num = String(idx + 1).padStart(2, '0');
      const strong = document.createElement('strong');
      strong.textContent = `${num}. ${slide.dataset.title}`;
      btn.appendChild(strong);
      btn.addEventListener('click', () => {
        renderSlide(idx);
        closeOverview();
      });
      overviewList.appendChild(btn);
    });
  }

  function toggleTheme() {
    const html = document.documentElement;
    const isDark = html.getAttribute('data-theme') === 'dark';
    const next = isDark ? 'light' : 'dark';
    html.setAttribute('data-theme', next);
    btnTheme.setAttribute('aria-pressed', String(next === 'dark'));
    btnTheme.textContent = next === 'dark' ? 'Light Mode (T)' : 'Dark Mode (T)';
  }

  function toggleNotes(forceState) {
    const shouldOpen = typeof forceState === 'boolean' ? forceState : notesDrawer.hidden;
    notesDrawer.hidden = !shouldOpen;
    btnNotes.setAttribute('aria-expanded', String(shouldOpen));
  }

  function openOverview() {
    overviewModal.hidden = false;
    btnCloseOverview.focus();
  }

  function closeOverview() {
    overviewModal.hidden = true;
    btnOverview.focus();
  }

  function setDemoButtonsDisabled(disabled) {
    btnAllow.disabled = disabled;
    btnDeny.disabled = disabled;
    btnBurst.disabled = disabled;
  }

  function renderEvents(events) {
    eventFeed.innerHTML = '';
    if (!Array.isArray(events) || events.length === 0) {
      demoStatus.className = 'status-box';
      demoStatus.textContent =
        'Connected to live API. No transfers yet: click "Send Valid File Transfer" or "Test Bad Token (403)" to see live results.';
      demoStatus.hidden = false;
      return;
    }

    demoStatus.hidden = true;
    events.forEach((ev) => {
      const row = document.createElement('div');
      row.className = 'event-row';

      const head = document.createElement('div');
      head.className = 'event-head';

      const tag = document.createElement('span');
      tag.className = `verdict-tag mono ${ev.decision === 'ALLOW' ? 'verdict-allow' : 'verdict-deny'}`;
      tag.textContent = `${ev.decision} (${ev.httpStatus})`;

      const meta = document.createElement('span');
      meta.className = 'mono';
      meta.textContent = `${ev.traceId} | ${ev.domain}`;

      head.appendChild(tag);
      head.appendChild(meta);

      const detail = document.createElement('div');
      const digestPart = ev.sha256 ? ` | hash:${ev.sha256}` : '';
      detail.textContent = `${ev.dataset}${digestPart} - ${ev.reason}`;

      row.appendChild(head);
      row.appendChild(detail);
      eventFeed.appendChild(row);
    });
  }

  async function fetchLiveEvents() {
    try {
      const res = await fetch('/api/events', { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      statAllow.textContent = String(data.metrics.allowed ?? 0);
      statDeny.textContent = String(data.metrics.denied ?? 0);
      statWorker.textContent = String(data.metrics.workerProcessed ?? 0);
      renderEvents(data.events);
    } catch (err) {
      demoStatus.hidden = false;
      demoStatus.className = 'status-box is-error';
      demoStatus.textContent = `Cannot reach the API container (${err.message}). Run: docker compose ps`;
    }
  }

  async function triggerExchange({ validToken }) {
    setDemoButtonsDisabled(true);
    demoStatus.hidden = false;
    demoStatus.className = 'status-box';
    demoStatus.textContent = 'Sending request to the policy API...';

    try {
      const payload = {
        domain: domainSelect.value,
        dataset: datasetInput.value.trim() || 'well-log-batch-2026q4.las',
        payloadSizeKb: Math.floor(128 + Math.random() * 512),
      };
      const headers = {
        'Content-Type': 'application/json',
        'X-Mesh-Token': validToken ? DEMO_VALID_TOKEN : 'invalid-expired-token',
      };
      await fetch('/api/exchange', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      await fetchLiveEvents();
      setTimeout(fetchLiveEvents, 1300);
    } catch (err) {
      demoStatus.className = 'status-box is-error';
      demoStatus.textContent = `Request failed (${err.message}). Check logs with: docker compose logs governance-gateway`;
    } finally {
      setDemoButtonsDisabled(false);
    }
  }

  async function triggerBurst() {
    setDemoButtonsDisabled(true);
    demoStatus.hidden = false;
    demoStatus.className = 'status-box';
    demoStatus.textContent = 'Sending 4 valid transfers and 1 blocked request so Grafana charts jump live...';

    try {
      const jobs = [
        { domain: 'energy.wellsite', dataset: 'seismic-block-a1.segy', token: DEMO_VALID_TOKEN },
        { domain: 'geotech.subsurface', dataset: 'core-sample-09.parquet', token: DEMO_VALID_TOKEN },
        { domain: 'esg.telemetry', dataset: 'emissions-sensor-jkt.json', token: DEMO_VALID_TOKEN },
        { domain: 'untrusted.external', dataset: 'unauthorized-dump.csv', token: DEMO_VALID_TOKEN },
        { domain: 'energy.wellsite', dataset: 'drilling-realtime-04.las', token: DEMO_VALID_TOKEN },
      ];
      await Promise.all(
        jobs.map((job) =>
          fetch('/api/exchange', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Mesh-Token': job.token },
            body: JSON.stringify({ domain: job.domain, dataset: job.dataset, payloadSizeKb: 384 }),
          })
        )
      );
      await fetchLiveEvents();
      setTimeout(fetchLiveEvents, 1500);
    } catch (err) {
      demoStatus.className = 'status-box is-error';
      demoStatus.textContent = `Test batch failed (${err.message}). Confirm Docker containers are running.`;
    } finally {
      setDemoButtonsDisabled(false);
    }
  }

  function startPolling() {
    if (pollIntervalId) return;
    pollIntervalId = setInterval(fetchLiveEvents, 4000);
  }

  function stopPolling() {
    if (!pollIntervalId) return;
    clearInterval(pollIntervalId);
    pollIntervalId = null;
  }

  async function loadBlueprint(fileName) {
    codeFileName.textContent = fileName;
    codeExplain.textContent = BLUEPRINT_GUIDES[fileName] || '';
    codeContent.textContent = `Loading ${fileName}...`;
    tabButtons.forEach((btn) => {
      btn.setAttribute('aria-selected', String(btn.dataset.file === fileName));
    });

    try {
      const res = await fetch(`/blueprints/${encodeURIComponent(fileName)}`, { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const text = await res.text();
      currentCodeText = text;
      codeContent.textContent = text;
    } catch (err) {
      currentCodeText = '';
      codeContent.textContent = `Could not load ${fileName} (${err.message}). Rebuild the deck container with: docker compose up -d --build`;
    }
  }

  btnPrev.addEventListener('click', () => renderSlide(currentIndex - 1));
  btnNext.addEventListener('click', () => renderSlide(currentIndex + 1));
  btnTheme.addEventListener('click', toggleTheme);
  btnNotes.addEventListener('click', () => toggleNotes());
  btnCloseNotes.addEventListener('click', () => toggleNotes(false));
  btnOverview.addEventListener('click', openOverview);
  btnCloseOverview.addEventListener('click', closeOverview);
  overviewModal.addEventListener('click', (e) => {
    if (e.target === overviewModal) closeOverview();
  });

  btnAllow.addEventListener('click', () => triggerExchange({ validToken: true }));
  btnDeny.addEventListener('click', () => triggerExchange({ validToken: false }));
  btnBurst.addEventListener('click', triggerBurst);
  btnRefresh.addEventListener('click', fetchLiveEvents);

  tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => loadBlueprint(btn.dataset.file));
  });

  btnCopyCode.addEventListener('click', async () => {
    if (!currentCodeText) return;
    try {
      await navigator.clipboard.writeText(currentCodeText);
      btnCopyCode.textContent = 'Copied';
      setTimeout(() => {
        btnCopyCode.textContent = 'Copy File';
      }, 1500);
    } catch {
      btnCopyCode.textContent = 'Copy Unavailable';
      setTimeout(() => {
        btnCopyCode.textContent = 'Copy File';
      }, 1500);
    }
  });

  document.addEventListener('keydown', (e) => {
    const tag = document.activeElement ? document.activeElement.tagName : '';
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

    if (e.key === 'Escape') {
      if (!overviewModal.hidden) closeOverview();
      if (!notesDrawer.hidden) toggleNotes(false);
      return;
    }
    if (typing) return;

    if (e.key === 'ArrowRight' || e.key === 'PageDown') {
      e.preventDefault();
      renderSlide(currentIndex + 1);
    } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
      e.preventDefault();
      renderSlide(currentIndex - 1);
    } else if (e.key === 'n' || e.key === 'N') {
      toggleNotes();
    } else if (e.key === 't' || e.key === 'T') {
      toggleTheme();
    } else if (e.key === 'g' || e.key === 'G') {
      if (overviewModal.hidden) openOverview();
      else closeOverview();
    } else if (e.key >= '1' && e.key <= String(totalSlides)) {
      renderSlide(Number(e.key) - 1);
    }
  });

  renderSlide(0);
})();
