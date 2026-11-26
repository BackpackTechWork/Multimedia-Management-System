// Main Drive client interactions and chunked uploader
window.getCurrentFolderId = function() {
  if (window.driveContext && window.driveContext.currentFolderId) {
    return window.driveContext.currentFolderId;
  }

  const folderMatch = window.location.pathname.match(/^\/folders\/(\d+)\/?$/);
  if (folderMatch) return folderMatch[1];

  return '';
};

let notificationAudio = null;

window.primeNotificationSound = function() {
  if (!notificationAudio) {
    notificationAudio = new Audio('/sounds/Notification%20Sound.mp3');
    notificationAudio.preload = 'auto';
  }

  const previousVolume = notificationAudio.volume;
  notificationAudio.volume = 0;
  notificationAudio.play()
    .then(() => {
      notificationAudio.pause();
      notificationAudio.currentTime = 0;
      notificationAudio.volume = previousVolume;
    })
    .catch(() => {
      notificationAudio.volume = previousVolume;
    });
};

window.playNotificationSound = function() {
  return new Promise((resolve) => {
    const audio = notificationAudio || new Audio('/sounds/Notification%20Sound.mp3');
    notificationAudio = audio;
    audio.volume = 1;
    audio.currentTime = 0;
    audio.addEventListener('ended', resolve);
    audio.addEventListener('error', resolve);
    audio.play().catch(err => {
      console.warn('Audio play failed:', err);
      resolve();
    });
    setTimeout(resolve, 2500);
  });
};

document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('[data-stop-propagation]').forEach(element => {
    element.addEventListener('click', event => event.stopPropagation());
  });
  const csrfToken = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content');
  const currentTab = window.driveContext?.tab || 'my-drive';
  const isTrashTab = currentTab === 'trash';
  const currentFolderCanEdit = window.driveContext?.currentFolderCanEdit === true || window.driveContext?.currentFolderCanEdit === 'true';
  
  // --- CLICK-BASED DROPDOWNS & SIDEBAR ACTIONS ---
  const newDropdownBtn = document.getElementById('new-dropdown-btn');
  const newDropdownMenu = document.getElementById('new-dropdown-menu');
  const sidebarUploadBtn = document.getElementById('sidebar-upload-btn');
  const sidebarNewFolderBtn = document.getElementById('new-folder-modal-btn');
  const sidebarFolderUploadBtn = document.getElementById('sidebar-folder-upload-btn');
  const profileDropdownBtn = document.getElementById('profile-dropdown-btn');
  const profileDropdownMenu = document.getElementById('profile-dropdown-menu');
  const mobileSidebarToggle = document.getElementById('mobile-sidebar-toggle');
  const mobileSidebarClose = document.getElementById('mobile-sidebar-close');
  const driveSidebar = document.getElementById('drive-sidebar');
  const driveSidebarBackdrop = document.getElementById('drive-sidebar-backdrop');
  const itemsGridContainer = document.getElementById('items-grid-container');
  const layoutListBtn = document.getElementById('layout-list-btn');
  const layoutGridBtn = document.getElementById('layout-grid-btn');
  const DRIVE_LAYOUT_KEY = 'harbor-drive-layout';

  // Keep selection intact on toolbar clicks, including empty-selection notices.
  document.querySelector('.drive-action-bar')?.addEventListener('click', event => event.stopPropagation());
  document.querySelector('.drive-action-bar')?.addEventListener('click', event => {
    if (!event.target.closest('button')) return;
    if (!window.selectedItems?.().length) {
      event.stopImmediatePropagation();
      window.showDriveToast?.('Select at least one file or folder first.', 'warning');
    } else if (currentTab === 'everyone' && !event.target.closest('#detail-download-btn')) {
      event.stopImmediatePropagation();
      window.showDriveToast?.('Files in this tab are read-only.', 'warning');
    }
  }, true);

  function applyDriveLayout(layout) {
    if (!itemsGridContainer) return;

    const resolvedLayout = layout === 'list' ? 'list' : 'grid';
    itemsGridContainer.classList.toggle('drive-layout-list', resolvedLayout === 'list');
    itemsGridContainer.classList.toggle('drive-layout-grid', resolvedLayout === 'grid');
    layoutListBtn?.setAttribute('aria-pressed', String(resolvedLayout === 'list'));
    layoutGridBtn?.setAttribute('aria-pressed', String(resolvedLayout === 'grid'));

    try {
      localStorage.setItem(DRIVE_LAYOUT_KEY, resolvedLayout);
    } catch {
      // Storage may be unavailable in restricted/private browser contexts.
    }
  }

  let savedDriveLayout = 'grid';
  try {
    savedDriveLayout = localStorage.getItem(DRIVE_LAYOUT_KEY) || 'grid';
  } catch {
    savedDriveLayout = 'grid';
  }
  applyDriveLayout(savedDriveLayout);

  layoutListBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    applyDriveLayout('list');
  });

  layoutGridBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    applyDriveLayout('grid');
  });

  const SIDEBAR_MY_DRIVE_OPEN_KEY = 'harbor-drive-sidebar-my-drive-open';
  const sidebarMyDriveGroup = document.getElementById('sidebar-my-drive-group');
  if (sidebarMyDriveGroup) {
    sidebarMyDriveGroup.addEventListener('toggle', () => {
      try {
        localStorage.setItem(SIDEBAR_MY_DRIVE_OPEN_KEY, sidebarMyDriveGroup.open ? '1' : '0');
      } catch {
        // Storage may be unavailable in restricted/private browser contexts.
      }
    });
  }

  function isMobileSidebar() {
    return window.matchMedia('(max-width: 1023px)').matches;
  }

  function openSidebar() {
    if (!driveSidebar || !driveSidebarBackdrop) return;

    driveSidebar.classList.add('is-open');
    driveSidebarBackdrop.classList.add('is-open');
    document.body.classList.add('sidebar-open');
    if (mobileSidebarToggle) mobileSidebarToggle.setAttribute('aria-expanded', 'true');
  }

  function closeSidebar() {
    if (!driveSidebar || !driveSidebarBackdrop) return;

    driveSidebar.classList.remove('is-open');
    driveSidebarBackdrop.classList.remove('is-open');
    document.body.classList.remove('sidebar-open');
    if (mobileSidebarToggle) mobileSidebarToggle.setAttribute('aria-expanded', 'false');
  }

  function canWriteCurrentFolder() {
    if (currentFolderCanEdit) return true;
    alert('You only have viewer access here. Ask the owner for editor access to upload or create folders.');
    return false;
  }

  [newDropdownBtn, sidebarNewFolderBtn, sidebarUploadBtn, sidebarFolderUploadBtn].forEach(control => {
    if (!control || currentFolderCanEdit) return;
    control.classList.add('opacity-50', 'cursor-not-allowed');
    control.title = 'Editor access is required to upload or create folders here';
  });

  if (mobileSidebarToggle) {
    mobileSidebarToggle.addEventListener('click', (e) => {
      e.stopPropagation();
      if (driveSidebar && driveSidebar.classList.contains('is-open')) closeSidebar();
      else openSidebar();
    });
  }

  if (mobileSidebarClose) {
    mobileSidebarClose.addEventListener('click', (e) => {
      e.stopPropagation();
      closeSidebar();
    });
  }

  if (driveSidebarBackdrop) {
    driveSidebarBackdrop.addEventListener('click', closeSidebar);
  }

  if (driveSidebar) {
    driveSidebar.querySelectorAll('a').forEach(link => {
      link.addEventListener('click', () => {
        if (isMobileSidebar()) closeSidebar();
      });
    });
  }

  window.addEventListener('resize', () => {
    if (!isMobileSidebar()) closeSidebar();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && driveSidebar?.classList.contains('is-open')) {
      closeSidebar();
    }
  });

  // --- SEARCH FILTERS (desktop inline + mobile popover) ---
  const SEARCH_FILTERS_KEY = 'harbor-drive-search-filters-expanded';
  const SEARCH_FILTER_SECTIONS_KEY = 'harbor-drive-search-filter-sections';
  const searchFiltersToggle = document.getElementById('search-filters-toggle');
  const searchFiltersPanel = document.getElementById('search-filters-panel');
  const driveSearchFilters = document.getElementById('drive-search-filters');
  const driveSearchForm = document.getElementById('drive-search-form');
  const driveSearchShell = document.getElementById('drive-search-shell');
  const searchFilterSections = Array.from(document.querySelectorAll('[data-filter-section]'));
  const desktopSearchMedia = window.matchMedia('(min-width: 1024px)');

  function isDesktopSearchLayout() {
    return desktopSearchMedia.matches;
  }

  function positionSearchFiltersPanel() {
    if (!searchFiltersPanel || !driveSearchShell) return;
    const rect = driveSearchShell.getBoundingClientRect();
    const top = Math.max(rect.bottom + 10, 72);
    searchFiltersPanel.style.setProperty('--search-filters-top', `${top}px`);
  }

  function readSearchFilterSections() {
    try {
      const stored = JSON.parse(localStorage.getItem(SEARCH_FILTER_SECTIONS_KEY) || '{}');
      return {
        type: stored.type === true,
        sort: stored.sort === true
      };
    } catch {
      return { type: false, sort: false };
    }
  }

  function writeSearchFilterSections(state) {
    try {
      localStorage.setItem(SEARCH_FILTER_SECTIONS_KEY, JSON.stringify(state));
    } catch {
      // Storage may be unavailable in restricted/private browser contexts.
    }
  }

  function applySearchFilterSection(sectionEl, open, { persist = true } = {}) {
    if (!sectionEl) return;
    const key = sectionEl.getAttribute('data-filter-section');
    const toggle = sectionEl.querySelector('.search-filters-section__toggle');
    sectionEl.classList.toggle('is-open', open);
    toggle?.setAttribute('aria-expanded', String(open));

    if (!persist || !key) return;
    const next = readSearchFilterSections();
    next[key] = open;
    writeSearchFilterSections(next);
  }

  function restoreSearchFilterSections() {
    const state = readSearchFilterSections();
    searchFilterSections.forEach(sectionEl => {
      const key = sectionEl.getAttribute('data-filter-section');
      applySearchFilterSection(sectionEl, state[key] === true, { persist: false });
    });
  }

  function applySearchFiltersExpanded(expanded, { persist = true } = {}) {
    if (!searchFiltersToggle || !searchFiltersPanel) return;

    const isExpanded = expanded === true && !isDesktopSearchLayout();
    if (isExpanded) {
      positionSearchFiltersPanel();
      searchFiltersPanel.hidden = false;
      searchFiltersPanel.classList.remove('hidden');
      requestAnimationFrame(() => {
        positionSearchFiltersPanel();
        searchFiltersPanel.classList.add('is-open');
      });
    } else {
      searchFiltersPanel.classList.remove('is-open');
      window.setTimeout(() => {
        if (searchFiltersToggle.getAttribute('aria-expanded') === 'true' && !isDesktopSearchLayout()) return;
        searchFiltersPanel.hidden = true;
        searchFiltersPanel.classList.add('hidden');
      }, 200);
    }

    searchFiltersToggle.setAttribute('aria-expanded', String(isExpanded));
    searchFiltersToggle.classList.toggle('is-active', isExpanded);

    if (!persist || isDesktopSearchLayout()) return;
    try {
      localStorage.setItem(SEARCH_FILTERS_KEY, isExpanded ? '1' : '0');
    } catch {
      // Storage may be unavailable in restricted/private browser contexts.
    }
  }

  const repositionOpenSearchFilters = () => {
    if (isDesktopSearchLayout()) {
      applySearchFiltersExpanded(false, { persist: false });
      return;
    }
    if (searchFiltersToggle?.getAttribute('aria-expanded') === 'true') {
      positionSearchFiltersPanel();
    }
  };
  window.addEventListener('resize', repositionOpenSearchFilters);
  window.addEventListener('scroll', repositionOpenSearchFilters, true);
  desktopSearchMedia.addEventListener?.('change', repositionOpenSearchFilters);

  let savedSearchFiltersExpanded = false;
  try {
    savedSearchFiltersExpanded = localStorage.getItem(SEARCH_FILTERS_KEY) === '1';
  } catch {
    savedSearchFiltersExpanded = false;
  }
  restoreSearchFilterSections();
  applySearchFiltersExpanded(!isDesktopSearchLayout() && savedSearchFiltersExpanded, { persist: false });

  searchFiltersToggle?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (isDesktopSearchLayout()) return;
    if (newDropdownMenu) newDropdownMenu.classList.add('hidden');
    if (profileDropdownMenu) profileDropdownMenu.classList.add('hidden');
    const nextExpanded = searchFiltersToggle.getAttribute('aria-expanded') !== 'true';
    applySearchFiltersExpanded(nextExpanded);
  });

  searchFilterSections.forEach(sectionEl => {
    const toggle = sectionEl.querySelector('.search-filters-section__toggle');
    toggle?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const willOpen = !sectionEl.classList.contains('is-open');
      applySearchFilterSection(sectionEl, willOpen);
    });
  });

  [
    { id: 'search-type-dropdown', inputId: 'search-type-input' },
    { id: 'search-sortBy-dropdown', inputId: 'search-sortBy-input' }
  ].forEach(({ id, inputId }) => {
    const group = document.getElementById(id);
    const input = document.getElementById(inputId);
    if (!group || !input || !driveSearchForm) return;

    group.querySelectorAll('.dropdown-item').forEach(item => {
      item.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const value = item.getAttribute('data-value');
        if (input.value === value) {
          applySearchFiltersExpanded(false);
          return;
        }
        input.value = value;
        driveSearchForm.submit();
      });
    });
  });

  // --- CUSTOM FILTER DROPDOWNS ---
  const filterDropdownConfigs = [
    { id: 'search-type-dropdown-desktop', inputId: 'search-type-input' },
    { id: 'search-sortBy-dropdown-desktop', inputId: 'search-sortBy-input' },
    { id: 'storage-type-dropdown', inputId: 'storage-type-input' },
    { id: 'storage-modified-dropdown', inputId: 'storage-modified-input' },
    { id: 'storage-source-dropdown', inputId: 'storage-source-input' },
    { id: 'devices-type-dropdown', inputId: 'devices-type-input' },
    { id: 'devices-activity-dropdown', inputId: 'devices-activity-input' }
  ];
  const filterDropdowns = filterDropdownConfigs
    .map(({ id, inputId }) => {
      const el = document.getElementById(id);
      return el ? { el, inputId } : null;
    })
    .filter(Boolean);

  const closeAllFilterDropdowns = (exceptEl = null) => {
    filterDropdowns.forEach(({ el }) => {
      if (el !== exceptEl) el.querySelector('.dropdown-menu')?.classList.add('hidden');
    });
  };

  const isInsideFilterDropdown = (target) =>
    filterDropdowns.some(({ el }) => el.contains(target)) ||
    Boolean(driveSearchFilters?.contains(target));

  filterDropdowns.forEach(({ el, inputId }) => {
    const trigger = el.querySelector('.dropdown-trigger');
    const menu = el.querySelector('.dropdown-menu');
    const input = document.getElementById(inputId);
    const form = el.closest('form') || driveSearchForm;
    if (!trigger || !menu) return;

    trigger.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const shouldOpen = menu.classList.contains('hidden');
      closeAllFilterDropdowns();
      applySearchFiltersExpanded(false);
      if (shouldOpen) menu.classList.remove('hidden');
      if (newDropdownMenu) newDropdownMenu.classList.add('hidden');
      if (profileDropdownMenu) profileDropdownMenu.classList.add('hidden');
    });

    el.querySelectorAll('.dropdown-item').forEach(item => {
      item.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const value = item.getAttribute('data-value');
        menu.classList.add('hidden');
        if (!input || !form) return;
        if (input.value === value) return;
        input.value = value;
        form.submit();
      });
    });
  });

  if (newDropdownBtn && newDropdownMenu) {
    newDropdownBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!canWriteCurrentFolder()) return;
      newDropdownMenu.classList.toggle('hidden');
      if (profileDropdownMenu) profileDropdownMenu.classList.add('hidden');
      closeAllFilterDropdowns();
      applySearchFiltersExpanded(false);
    });
  }

  if (profileDropdownBtn && profileDropdownMenu) {
    profileDropdownBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      profileDropdownMenu.classList.toggle('hidden');
      if (newDropdownMenu) newDropdownMenu.classList.add('hidden');
      closeAllFilterDropdowns();
      applySearchFiltersExpanded(false);
    });
  }

  // Close dropdowns when clicking outside
  document.addEventListener('click', (e) => {
    if (!isInsideFilterDropdown(e.target)) {
      closeAllFilterDropdowns();
      if (searchFiltersToggle?.getAttribute('aria-expanded') === 'true') {
        applySearchFiltersExpanded(false);
      }
    }
    if (newDropdownMenu && newDropdownBtn && !newDropdownBtn.contains(e.target) && !newDropdownMenu.contains(e.target)) {
      newDropdownMenu.classList.add('hidden');
    }
    if (profileDropdownMenu && profileDropdownBtn && !profileDropdownBtn.contains(e.target) && !profileDropdownMenu.contains(e.target)) {
      profileDropdownMenu.classList.add('hidden');
    }
  });

  // Sidebar upload button
  if (sidebarUploadBtn) {
    sidebarUploadBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!canWriteCurrentFolder()) return;
      if (newDropdownMenu) newDropdownMenu.classList.add('hidden');
      const uploadInput = document.getElementById('upload-input');
      if (uploadInput) uploadInput.click();
    });
  }

  // Sidebar new folder button
  if (sidebarNewFolderBtn) {
    sidebarNewFolderBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!canWriteCurrentFolder()) return;
      if (newDropdownMenu) newDropdownMenu.classList.add('hidden');
      const modal = document.getElementById('new-folder-modal');
      if (modal) {
        modal.classList.remove('hidden');
        const input = document.getElementById('new-folder-name');
        if (input) {
          input.value = '';
          input.focus();
        }
      }
    });
  }
  
  // Selection state
  let selectedItems = []; // Array of elements currently selected
  const items = document.querySelectorAll('.grid-item');
  const detailsAside = document.getElementById('details-aside');
  const detailsPane = document.getElementById('details-pane');
  const trashSelectionActions = document.getElementById('trash-selection-actions');
  const trashSelectionCount = document.getElementById('trash-selection-count');
  let justDragged = false;
  let internalItemDrag = false;
  const DRIVE_ITEMS_MIME = 'application/x-harbor-drive-items';
  const DRIVE_TOAST_STORAGE_KEY = 'harbor-drive-toast';

  function showDriveToast(message, type = 'info', duration = 5200) {
    if (!message) return;
    const toastDuration = Number.isFinite(duration) ? Math.max(duration, 1800) : 5200;

    let container = document.getElementById('drive-toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'drive-toast-container';
      container.className = 'fixed bottom-4 right-4 left-4 md:left-auto z-[10000] flex flex-col gap-2 pointer-events-none';
      container.style.maxWidth = '26rem';
      document.body.appendChild(container);
    }

    const tones = {
      success: {
        icon: 'bi-check-circle-fill',
        iconClass: 'text-brand-teal bg-teal-50 border-brand-teal/20',
        progressClass: 'bg-brand-teal'
      },
      error: {
        icon: 'bi-exclamation-circle-fill',
        iconClass: 'text-red-600 bg-red-50 border-red-200',
        progressClass: 'bg-red-500'
      },
      warning: {
        icon: 'bi-exclamation-triangle-fill',
        iconClass: 'text-amber-700 bg-amber-50 border-amber-200',
        progressClass: 'bg-amber-500'
      },
      info: {
        icon: 'bi-info-circle-fill',
        iconClass: 'text-brand-teal bg-teal-50 border-brand-teal/20',
        progressClass: 'bg-brand-teal'
      }
    };
    const tone = tones[type] || tones.info;

    const toast = document.createElement('div');
    toast.className = 'pointer-events-auto bg-white border border-gray-200 shadow-xl rounded-xl overflow-hidden select-none transition duration-200 translate-y-2 opacity-0';
    toast.setAttribute('role', type === 'error' ? 'alert' : 'status');

    const content = document.createElement('div');
    content.className = 'flex items-center gap-3 px-4 py-3';

    const iconWrap = document.createElement('div');
    iconWrap.className = `w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${tone.iconClass}`;
    iconWrap.innerHTML = `<i class="bi ${tone.icon} text-base"></i>`;

    const text = document.createElement('div');
    text.className = 'min-w-0 flex-1 text-sm font-semibold text-gray-800 leading-tight';
    text.textContent = message;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'p-1.5 -mr-1 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-md transition';
    closeBtn.setAttribute('aria-label', 'Dismiss notification');
    closeBtn.innerHTML = '<i class="bi bi-x-lg text-xs"></i>';

    const progressTrack = document.createElement('div');
    progressTrack.className = 'h-1 bg-gray-100 overflow-hidden';

    const progressBar = document.createElement('div');
    progressBar.className = `${tone.progressClass} h-1`;
    progressBar.style.width = '100%';
    progressBar.style.transition = `width ${toastDuration}ms linear`;
    progressTrack.appendChild(progressBar);

    content.append(iconWrap, text, closeBtn);
    toast.append(content, progressTrack);
    container.appendChild(toast);

    let removeTimeoutId = null;
    const dismiss = () => {
      window.clearTimeout(removeTimeoutId);
      toast.classList.add('translate-y-2', 'opacity-0');
      setTimeout(() => toast.remove(), 220);
    };

    closeBtn.addEventListener('click', dismiss);

    requestAnimationFrame(() => {
      toast.classList.remove('translate-y-2', 'opacity-0');
      requestAnimationFrame(() => {
        progressBar.style.width = '0%';
      });
    });

    removeTimeoutId = setTimeout(dismiss, toastDuration);
  }

  function queueDriveToast(message, type = 'info', duration = 5200) {
    sessionStorage.setItem(DRIVE_TOAST_STORAGE_KEY, JSON.stringify({ message, type, duration }));
  }

  function showQueuedDriveToast() {
    const rawToast = sessionStorage.getItem(DRIVE_TOAST_STORAGE_KEY);
    if (!rawToast) return;

    sessionStorage.removeItem(DRIVE_TOAST_STORAGE_KEY);
    try {
      const toast = JSON.parse(rawToast);
      showDriveToast(toast.message, toast.type, toast.duration);
    } catch {
      showDriveToast(rawToast);
    }
  }

  window.showDriveToast = showDriveToast;
  window.queueDriveToast = queueDriveToast;
  showQueuedDriveToast();

  const instantTooltip = document.createElement('div');
  instantTooltip.id = 'instant-action-tooltip';
  instantTooltip.className = 'fixed z-[10001] hidden pointer-events-none bg-gray-900 text-white text-[11px] font-semibold px-2 py-1 rounded-md shadow-lg whitespace-nowrap opacity-0 transition-opacity duration-75';
  document.body.appendChild(instantTooltip);

  function positionInstantTooltip(target) {
    const label = target.dataset.tooltip;
    if (!label) return;

    instantTooltip.textContent = label;
    instantTooltip.classList.remove('hidden');
    instantTooltip.style.left = '0px';
    instantTooltip.style.top = '0px';

    const targetRect = target.getBoundingClientRect();
    const tooltipRect = instantTooltip.getBoundingClientRect();
    const padding = 8;
    const left = Math.min(
      Math.max(targetRect.left + (targetRect.width / 2) - (tooltipRect.width / 2), padding),
      window.innerWidth - tooltipRect.width - padding
    );
    const preferredTop = targetRect.bottom + padding;
    const top = preferredTop + tooltipRect.height <= window.innerHeight - padding
      ? preferredTop
      : Math.max(targetRect.top - tooltipRect.height - padding, padding);

    instantTooltip.style.left = `${left}px`;
    instantTooltip.style.top = `${top}px`;
    instantTooltip.classList.remove('opacity-0');
  }

  function hideInstantTooltip() {
    instantTooltip.classList.add('opacity-0');
    instantTooltip.classList.add('hidden');
  }

  document.addEventListener('pointerover', (e) => {
    const target = e.target.closest('[data-tooltip]');
    if (!target) return;
    if (e.relatedTarget && target.contains(e.relatedTarget)) return;
    positionInstantTooltip(target);
  });

  document.addEventListener('pointerout', (e) => {
    const target = e.target.closest('[data-tooltip]');
    if (!target) return;
    if (e.relatedTarget && target.contains(e.relatedTarget)) return;
    hideInstantTooltip();
  });

  document.addEventListener('focusin', (e) => {
    const target = e.target.closest('[data-tooltip]');
    if (target) positionInstantTooltip(target);
  });

  document.addEventListener('focusout', (e) => {
    const target = e.target.closest('[data-tooltip]');
    if (!target) return;
    if (e.relatedTarget && target.contains(e.relatedTarget)) return;
    hideInstantTooltip();
  });

  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-tooltip]')) hideInstantTooltip();
  });

  // Custom Context Menu Overlay
  const contextMenu = document.createElement('div');
  contextMenu.id = 'custom-context-menu';
  contextMenu.className = 'fixed bg-white border border-gray-200 rounded-xl shadow-xl py-1 w-56 z-[9999] hidden select-none text-gray-700 text-xs font-semibold transition-all duration-100';
  contextMenu.innerHTML = `
    <button id="context-open" class="w-full text-left px-3 py-1.5 hover:bg-gray-100 flex items-center gap-2 transition duration-150">
      <i class="bi bi-folder2-open text-gray-500 text-sm"></i>
      <span>Open</span>
    </button>
    <div class="h-px bg-gray-200 my-1"></div>
    <button id="context-download" class="w-full text-left px-3 py-1.5 hover:bg-gray-100 flex items-center gap-2 transition duration-150">
      <i class="bi bi-download text-gray-500 text-sm"></i>
      <span>Download</span>
    </button>
    <button id="context-rename" class="w-full text-left px-3 py-1.5 hover:bg-gray-100 flex items-center gap-2 transition duration-150">
      <i class="bi bi-pencil text-gray-500 text-sm"></i>
      <span>Rename</span>
      <span class="context-shortcut ml-auto">F2</span>
    </button>
    <button id="context-copy-clipboard" class="w-full text-left px-3 py-1.5 hover:bg-gray-100 flex items-center gap-2 transition duration-150">
      <i class="bi bi-copy text-gray-500 text-sm"></i>
      <span>Copy</span>
      <span class="context-shortcut ml-auto">Ctrl+C</span>
    </button>
    <button id="context-cut-clipboard" class="w-full text-left px-3 py-1.5 hover:bg-gray-100 flex items-center gap-2 transition duration-150">
      <i class="bi bi-scissors text-gray-500 text-sm"></i>
      <span>Cut</span>
      <span class="context-shortcut ml-auto">Ctrl+X</span>
    </button>
    <button id="context-copy" class="w-full text-left px-3 py-1.5 hover:bg-gray-100 flex items-center gap-2 transition duration-150">
      <i class="bi bi-file-earmark-medical text-gray-500 text-sm"></i>
      <span>Copy to...</span>
    </button>
    <div class="h-px bg-gray-200 my-1"></div>
    <button id="context-share" class="w-full text-left px-3 py-1.5 hover:bg-gray-100 flex items-center gap-2 transition duration-150">
      <i class="bi bi-share text-gray-500 text-sm"></i>
      <span>Share</span>
      <span class="context-shortcut ml-auto">Ctrl+Alt+A</span>
    </button>
    <button id="context-copy-link" class="w-full text-left px-3 py-1.5 hover:bg-gray-100 flex items-center gap-2 transition duration-150 hidden">
      <i class="bi bi-link-45deg text-gray-500 text-sm"></i>
      <span>Copy link</span>
    </button>
    <button id="context-move" class="w-full text-left px-3 py-1.5 hover:bg-gray-100 flex items-center gap-2 transition duration-150">
      <i class="bi bi-folder-symlink text-gray-500 text-sm"></i>
      <span>Move to</span>
      <span class="context-shortcut ml-auto">Ctrl+Alt+M</span>
    </button>
    <button id="context-properties" class="w-full text-left px-3 py-1.5 hover:bg-gray-100 flex items-center gap-2 transition duration-150">
      <i class="bi bi-info-circle text-gray-500 text-sm"></i>
      <span>Details</span>
      <span class="context-shortcut ml-auto">Alt+V D</span>
    </button>
    <button id="context-versions" class="w-full text-left px-3 py-1.5 hover:bg-gray-100 flex items-center gap-2 transition duration-150 hidden">
      <i class="bi bi-clock-history text-gray-500 text-sm"></i>
      <span>Version history</span>
      <span class="context-shortcut ml-auto">Alt+V A</span>
    </button>
    <div class="h-px bg-gray-200 my-1"></div>
    <button id="context-delete" class="w-full text-left px-3 py-1.5 hover:bg-gray-100 text-red-600 flex items-center gap-2 transition duration-150">
      <i class="bi bi-trash text-red-500 text-sm"></i>
      <span>${isTrashTab ? 'Delete permanently' : 'Move to bin'}</span>
      <span class="context-shortcut ml-auto text-red-400">Del</span>
    </button>
  `;
  document.body.appendChild(contextMenu);

  // Custom Context Menu for Empty Space of the Drive
  const emptySpaceContextMenu = document.createElement('div');
  emptySpaceContextMenu.id = 'empty-space-context-menu';
  emptySpaceContextMenu.className = 'fixed bg-white border border-gray-200 rounded-xl shadow-xl py-1 w-48 z-[9999] hidden select-none text-gray-700 text-xs font-semibold transition-all duration-100';
  emptySpaceContextMenu.innerHTML = `
    <button id="empty-context-new-folder" class="w-full text-left px-3 py-1.5 hover:bg-gray-100 flex items-center gap-2 transition duration-150">
      <i class="bi bi-folder-plus text-brand-teal text-sm"></i>
      <span>New folder</span>
    </button>
    <div class="h-px bg-gray-200 my-1"></div>
    <button id="empty-context-upload-file" class="w-full text-left px-3 py-1.5 hover:bg-gray-100 flex items-center gap-2 transition duration-150">
      <i class="bi bi-file-earmark-arrow-up text-brand-teal text-sm"></i>
      <span>File upload</span>
    </button>
    <button id="empty-context-upload-folder" class="w-full text-left px-3 py-1.5 hover:bg-gray-100 flex items-center gap-2 transition duration-150">
      <i class="bi bi-folder-symlink text-brand-teal text-sm"></i>
      <span>Folder upload</span>
    </button>
    <div class="h-px bg-gray-200 my-1"></div>
    <button id="empty-context-paste" class="w-full text-left px-3 py-1.5 hover:bg-gray-100 flex items-center gap-2 transition duration-150">
      <i class="bi bi-clipboard-check text-gray-500 text-sm"></i>
      <span>Paste</span>
    </button>
  `;
  document.body.appendChild(emptySpaceContextMenu);

  function positionContextMenu(menu, clientX, clientY) {
    const viewportPadding = 10;
    const maxHeight = Math.max(window.innerHeight - (viewportPadding * 2), 120);

    menu.style.maxHeight = `${maxHeight}px`;
    menu.style.overflowY = 'auto';
    menu.style.left = '0px';
    menu.style.top = '0px';
    menu.style.visibility = 'hidden';
    menu.classList.remove('hidden');

    const rect = menu.getBoundingClientRect();
    const maxLeft = window.innerWidth - rect.width - viewportPadding;
    const maxTop = window.innerHeight - rect.height - viewportPadding;
    const left = Math.min(Math.max(clientX, viewportPadding), Math.max(maxLeft, viewportPadding));
    const top = Math.min(Math.max(clientY, viewportPadding), Math.max(maxTop, viewportPadding));

    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    menu.style.visibility = '';
  }

  const toolbarDeleteBtn = document.getElementById('detail-delete-btn');
  if (toolbarDeleteBtn && isTrashTab) {
    toolbarDeleteBtn.dataset.tooltip = 'Delete permanently';
    toolbarDeleteBtn.setAttribute('aria-label', 'Delete permanently');
    toolbarDeleteBtn.classList.add('text-red-600');
  }

  // Close button for the details aside panel (now just hides, doesn't clear selection)
  const closeDetailsBtn = document.getElementById('close-details-btn');
  if (closeDetailsBtn) {
    closeDetailsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (detailsAside) detailsAside.classList.add('details-aside--hidden');
    });
  }

  // --- SELECTION UTILITIES ---
  function clearSelection() {
    items.forEach(item => item.classList.remove('selected'));
    selectedItems = [];
    updateDetailsPane();
  }

  function selectItem(element, append = false) {
    if (!append) {
      clearSelection();
    }
    element.classList.add('selected');
    if (!selectedItems.includes(element)) {
      selectedItems.push(element);
    }
    updateDetailsPane();
  }

  function deselectItem(element) {
    element.classList.remove('selected');
    selectedItems = selectedItems.filter(el => el !== element);
    updateDetailsPane();
  }

  function selectAllItems() {
    selectedItems = Array.from(items);
    selectedItems.forEach(item => item.classList.add('selected'));
    updateDetailsPane();
  }

  function setSelectedItems(elements) {
    items.forEach(item => item.classList.remove('selected'));
    selectedItems = Array.from(elements || []).filter(Boolean);
    selectedItems.forEach(item => item.classList.add('selected'));
    updateDetailsPane();
  }

  function getClipboardItemsFromSelection() {
    return selectedItems.map(el => ({
      id: el.dataset.id,
      type: el.dataset.type,
      name: el.dataset.name || el.dataset.type
    }));
  }

  function updateTrashSelectionActions() {
    if (!trashSelectionActions) return;

    const count = selectedItems.length;
    trashSelectionActions.classList.toggle('hidden', count === 0);
    trashSelectionActions.classList.toggle('flex', count > 0);

    if (trashSelectionCount) {
      const itemLabel = count === 1 ? 'item' : 'items';
      trashSelectionCount.textContent = `${count} ${itemLabel} selected`;
    }
  }

  // Helper to open a folder or preview a file
  function openItem(item) {
    const type = item.dataset.type;
    const id = item.dataset.id;
    if (type === 'folder') {
      if (window.driveContext?.tab === 'everyone') {
        window.location.href = `/everyone/${window.driveContext.everyoneOwnerId}/folders/${id}`;
        return;
      }
      if (!window.driveContext || window.driveContext.tab === 'my-drive' || window.driveContext.tab === 'shared') {
        window.location.href = `/folders/${id}`;
      }
    } else {
      // Preview file
      const mime = item.dataset.mime || '';
      const ext = (item.dataset.ext || '').toLowerCase();
      let route = 'code';
      if (mime.startsWith('image/')) route = 'image';
      else if (mime === 'application/pdf' || ext === 'pdf') route = 'pdf';
      else if (mime.startsWith('video/')) route = 'video';
      else if (mime.startsWith('audio/')) route = 'audio';
      else if (ext === 'md') route = 'markdown';
      else if (['ai', 'eps', 'psd', 'psb', 'indd', 'xd', 'sketch'].includes(ext)) route = 'design';
      else if (['doc', 'docx'].includes(ext) || mime === 'application/msword' || mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') route = 'word';
      else if (['xls', 'xlsx', 'csv', 'ods'].includes(ext)) route = 'excel';
      else if (['ppt', 'pptx'].includes(ext) || mime === 'application/vnd.ms-powerpoint' || mime === 'application/vnd.openxmlformats-officedocument.presentationml.presentation') route = 'presentation';
      else if (ext === 'zip' || mime === 'application/zip' || mime === 'application/x-zip-compressed') route = 'zip';
      else if (!['js', 'ts', 'html', 'css', 'json', 'xml', 'sql', 'php', 'py', 'go', 'rs', 'cpp', 'c', 'cs', 'java', 'sh', 'bat', 'yaml', 'yml', 'ini', 'conf'].includes(ext) && !mime.startsWith('text/')) route = 'unsupported';
      
      window.open(`/preview/${route}/${id}`, '_blank');
    }
  }

  // Handle single clicks on item cards
  items.forEach(item => {
    item.draggable = !isTrashTab && currentTab !== 'everyone';
    item.querySelectorAll('img').forEach(image => {
      image.draggable = false;
    });

    item.addEventListener('click', (e) => {
      e.stopPropagation();
      if (justDragged) return;
      contextMenu.classList.add('hidden');

      if (e.ctrlKey || e.metaKey) {
        if (item.classList.contains('selected')) {
          deselectItem(item);
        } else {
          selectItem(item, true);
        }
      } else if (e.shiftKey && selectedItems.length > 0) {
        // Simple range selection between first selected item and current item
        const firstSelected = selectedItems[0];
        const allGridItems = Array.from(document.querySelectorAll('.grid-item'));
        const idx1 = allGridItems.indexOf(firstSelected);
        const idx2 = allGridItems.indexOf(item);
        const start = Math.min(idx1, idx2);
        const end = Math.max(idx1, idx2);
        
        clearSelection();
        for (let i = start; i <= end; i++) {
          selectItem(allGridItems[i], true);
        }
      } else {
        selectItem(item, false);
      }
    });

    // Double click to open folders or preview files
    item.addEventListener('dblclick', () => {
      openItem(item);
    });

    // Right click for context menu
    item.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();

      if (!selectedItems.includes(item)) {
        selectItem(item, false);
      }

      const copyLinkBtn = document.getElementById('context-copy-link');
      const versionsBtn = document.getElementById('context-versions');
      const shareToken = selectedItems.length === 1 ? (selectedItems[0].dataset.shareToken || '') : '';
      const isSingleFile = selectedItems.length === 1 && selectedItems[0].dataset.type === 'file';
      if (copyLinkBtn) copyLinkBtn.classList.toggle('hidden', !shareToken);
      if (versionsBtn) versionsBtn.classList.toggle('hidden', !isSingleFile);

      positionContextMenu(contextMenu, e.clientX, e.clientY);
    });

    if (!isTrashTab) {
      item.addEventListener('dragstart', (e) => {
        if (!selectedItems.includes(item)) {
          selectItem(item, false);
        }

        const payload = selectedItems.map(selected => ({
          id: selected.dataset.id,
          type: selected.dataset.type,
          name: selected.dataset.name || selected.dataset.type
        }));

        internalItemDrag = true;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData(DRIVE_ITEMS_MIME, JSON.stringify(payload));
        e.dataTransfer.setData('text/plain', payload.map(entry => entry.name).join(', '));
        selectedItems.forEach(selected => selected.classList.add('is-dragging'));
      });

      item.addEventListener('dragend', () => {
        internalItemDrag = false;
        items.forEach(candidate => {
          candidate.classList.remove('is-dragging', 'is-drop-target', 'is-moving');
        });
      });
    }
  });

  function readDraggedDriveItems(dataTransfer) {
    if (!dataTransfer) return [];

    try {
      const rawPayload = dataTransfer.getData(DRIVE_ITEMS_MIME);
      const payload = JSON.parse(rawPayload || '[]');
      return Array.isArray(payload) ? payload : [];
    } catch {
      return [];
    }
  }

  async function moveDriveItemsToFolder(draggedItems, destinationFolder) {
    const destinationFolderId = destinationFolder.dataset.id || null;
    if (draggedItems.some(entry => entry.type === 'folder' && entry.id === destinationFolderId)) {
      throw new Error('A folder cannot be moved into itself.');
    }

    destinationFolder.classList.add('is-moving');

    try {
      await Promise.all(draggedItems.map(async entry => {
        const payload = {
          destinationFolderId
        };

        if (entry.type === 'folder') payload.folderId = entry.id;
        else payload.fileId = entry.id;

        const res = await fetch(`/api/${entry.type}s/move`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-csrf-token': csrfToken
          },
          body: JSON.stringify(payload)
        });

        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || `Failed to move ${entry.name}`);
        }
      }));
    } finally {
      destinationFolder.classList.remove('is-moving');
    }
  }

  if (!isTrashTab) {
    const dropTargets = document.querySelectorAll('.grid-item[data-type="folder"], .sidebar-folder-drop-target');
    dropTargets.forEach(folder => {
      folder.addEventListener('dragenter', (e) => {
        if (!internalItemDrag) return;
        e.preventDefault();
        e.stopPropagation();
        folder.classList.add('is-drop-target');
      });

      folder.addEventListener('dragover', (e) => {
        if (!internalItemDrag) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
        folder.classList.add('is-drop-target');
      });

      folder.addEventListener('dragleave', (e) => {
        if (!folder.contains(e.relatedTarget)) {
          folder.classList.remove('is-drop-target');
        }
      });

      folder.addEventListener('drop', async (e) => {
        if (!internalItemDrag) return;
        e.preventDefault();
        e.stopPropagation();
        folder.classList.remove('is-drop-target');

        const draggedItems = readDraggedDriveItems(e.dataTransfer);
        if (draggedItems.length === 0) return;

        try {
          await moveDriveItemsToFolder(draggedItems, folder);
          queueDriveToast(`${draggedItems.length} item(s) moved`, 'success');
          window.location.reload();
        } catch (err) {
          showDriveToast(err.message || 'Unable to move the selected items.', 'error');
        }
      });
    });
  }

  // Event handlers for context menu items
  document.getElementById('context-open').addEventListener('click', (e) => {
    e.stopPropagation();
    const selected = selectedItems[0];
    if (selected) {
      selected.dispatchEvent(new Event('dblclick'));
    }
    contextMenu.classList.add('hidden');
  });

  document.getElementById('context-download').addEventListener('click', (e) => {
    e.stopPropagation();
    const btn = document.getElementById('detail-download-btn');
    if (btn) btn.click();
    contextMenu.classList.add('hidden');
  });

  document.getElementById('context-rename').addEventListener('click', (e) => {
    e.stopPropagation();
    const btn = document.getElementById('detail-rename-btn');
    if (btn) btn.click();
    contextMenu.classList.add('hidden');
  });

  document.getElementById('context-copy-clipboard').addEventListener('click', (e) => {
    e.stopPropagation();
    window.driveClipboard?.copySelection();
    contextMenu.classList.add('hidden');
  });

  document.getElementById('context-cut-clipboard').addEventListener('click', (e) => {
    e.stopPropagation();
    window.driveClipboard?.cutSelection();
    contextMenu.classList.add('hidden');
  });

  document.getElementById('context-copy').addEventListener('click', (e) => {
    e.stopPropagation();
    const btn = document.getElementById('detail-copy-btn');
    if (btn) btn.click();
    contextMenu.classList.add('hidden');
  });

  document.getElementById('context-share').addEventListener('click', (e) => {
    e.stopPropagation();
    const btn = document.getElementById('detail-share-btn');
    if (btn) btn.click();
    contextMenu.classList.add('hidden');
  });

  document.getElementById('context-copy-link')?.addEventListener('click', async (e) => {
    e.stopPropagation();
    contextMenu.classList.add('hidden');
    const item = selectedItems.length === 1 ? selectedItems[0] : null;
    const token = item?.dataset.shareToken;
    if (!token) {
      showDriveToast?.('No share link for this item', 'warning');
      return;
    }

    const link = `${window.location.origin}/share/${token}`;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(link);
      } else {
        const input = document.createElement('input');
        input.value = link;
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        input.remove();
      }
      showDriveToast?.('Link copied', 'success');
    } catch {
      showDriveToast?.('Unable to copy link', 'error');
    }
  });

  document.getElementById('context-move').addEventListener('click', (e) => {
    e.stopPropagation();
    const btn = document.getElementById('detail-move-btn');
    if (btn) btn.click();
    contextMenu.classList.add('hidden');
  });

  document.getElementById('context-properties').addEventListener('click', (e) => {
    e.stopPropagation();
    if (detailsAside) {
      detailsAside.classList.remove('details-aside--hidden');
    }
    contextMenu.classList.add('hidden');
  });

  document.getElementById('context-versions')?.addEventListener('click', (e) => {
    e.stopPropagation();
    contextMenu.classList.add('hidden');
    document.getElementById('detail-versions-btn')?.click();
  });

  document.getElementById('context-delete').addEventListener('click', (e) => {
    e.stopPropagation();
    const btn = document.getElementById('detail-delete-btn');
    if (btn) btn.click();
    contextMenu.classList.add('hidden');
  });

  // Event handlers for empty space context menu items
  document.getElementById('empty-context-new-folder').addEventListener('click', (e) => {
    e.stopPropagation();
    emptySpaceContextMenu.classList.add('hidden');
    if (!canWriteCurrentFolder()) return;
    const btn = document.getElementById('new-folder-modal-btn');
    if (btn) btn.click();
  });

  document.getElementById('empty-context-upload-file').addEventListener('click', (e) => {
    e.stopPropagation();
    emptySpaceContextMenu.classList.add('hidden');
    if (!canWriteCurrentFolder()) return;
    const btn = document.getElementById('sidebar-upload-btn');
    if (btn) btn.click();
  });

  document.getElementById('empty-context-upload-folder').addEventListener('click', (e) => {
    e.stopPropagation();
    emptySpaceContextMenu.classList.add('hidden');
    if (!canWriteCurrentFolder()) return;
    const btn = document.getElementById('sidebar-folder-upload-btn');
    if (btn) btn.click();
  });

  document.getElementById('empty-context-paste').addEventListener('click', (e) => {
    e.stopPropagation();
    emptySpaceContextMenu.classList.add('hidden');
    window.driveClipboard?.paste();
  });

  async function applyTrashAction(action, selected, { confirmMessage, emptyMessage, successMessage, failureMessage }) {
    if (!selected || selected.length === 0) {
      if (emptyMessage) showDriveToast(emptyMessage, 'warning', 7000);
      return false;
    }

    if (confirmMessage && !await confirm(confirmMessage)) {
      return false;
    }

    const res = await fetch('/api/trash/bulk', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-csrf-token': csrfToken
      },
      body: JSON.stringify({
        action,
        items: selected.map(el => ({
          entityId: el.dataset.id,
          entityType: el.dataset.type
        }))
      })
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || failureMessage || 'Trash action failed');
    }

    selected.slice(0, data.processed || selected.length).forEach(el => el.remove());
    if (data.failed > 0) {
      queueDriveToast(`${data.processed || 0} item(s) completed, ${data.failed} failed`, 'warning', 8000);
    } else if (successMessage) {
      queueDriveToast(successMessage, 'success', 7000);
    }
    window.location.reload();
    return true;
  }

  window.moveSelectedToTrash = function(selectedOverride) {
    const selected = selectedOverride || (window.selectedItems ? window.selectedItems() : []);
    return applyTrashAction('move', selected, {
      confirmMessage: `Move ${selected.length} selected item(s) to trash?`,
      emptyMessage: 'Select at least one item first.',
      successMessage: `${selected.length} item(s) moved to trash`,
      failureMessage: 'Move to trash failed'
    }).catch(err => {
      console.error(err);
      showDriveToast(err.message || 'Move to trash failed', 'error', 7000);
    });
  };

  window.restoreSelected = function(selectedOverride) {
    const selected = selectedOverride || (window.selectedItems ? window.selectedItems() : []);
    return applyTrashAction('restore', selected, {
      emptyMessage: 'Select at least one item to restore.',
      successMessage: `${selected.length} item(s) restored`,
      failureMessage: 'Restore failed'
    }).catch(err => {
      console.error(err);
      showDriveToast(err.message || 'Restore failed', 'error', 7000);
    });
  };

  window.purgeSelected = function(selectedOverride) {
    const selected = selectedOverride || (window.selectedItems ? window.selectedItems() : []);
    return applyTrashAction('purge', selected, {
      confirmMessage: 'Permanently delete selected item(s) from disk? This action CANNOT be undone.',
      emptyMessage: 'Select at least one item to delete permanently.',
      successMessage: `${selected.length} item(s) permanently deleted`,
      failureMessage: 'Permanent delete failed'
    }).catch(err => {
      console.error(err);
      showDriveToast(err.message || 'Permanent delete failed', 'error', 7000);
    });
  };

  const trashRestoreBtn = document.getElementById('trash-restore-selected-btn');
  if (trashRestoreBtn) {
    trashRestoreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      window.restoreSelected();
    });
  }

  const trashPurgeBtn = document.getElementById('trash-purge-selected-btn');
  if (trashPurgeBtn) {
    trashPurgeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      window.purgeSelected();
    });
  }

  // Clear selections and close dropdowns on clicking white spaces
  document.addEventListener('click', (e) => {
    if (justDragged) {
      justDragged = false;
      return;
    }
    if (isInsideFilterDropdown(e.target) ||
        e.target.closest('#new-dropdown-btn, #new-dropdown-menu, #profile-dropdown-btn, #profile-dropdown-menu')) {
      return;
    }
    clearSelection();
    if (newDropdownMenu) newDropdownMenu.classList.add('hidden');
    if (profileDropdownMenu) profileDropdownMenu.classList.add('hidden');
    closeAllFilterDropdowns();
    contextMenu.classList.add('hidden');
    emptySpaceContextMenu.classList.add('hidden');
  });

  document.addEventListener('contextmenu', (e) => {
    if (!e.target.closest('.grid-item')) {
      contextMenu.classList.add('hidden');
    }
    if (!e.target.closest('#items-grid-container')) {
      emptySpaceContextMenu.classList.add('hidden');
    }
  });

  // Right-click on empty space inside items grid container
  if (itemsGridContainer) {
    itemsGridContainer.addEventListener('contextmenu', (e) => {
      // If right click is on a grid item, do nothing here (item contextmenu handler will handle it)
      if (e.target.closest('.grid-item')) {
        emptySpaceContextMenu.classList.add('hidden');
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      // Clear selection
      clearSelection();

      positionContextMenu(emptySpaceContextMenu, e.clientX, e.clientY);

      // Hide the item context menu
      contextMenu.classList.add('hidden');
    });
  }

  // --- DETAILS PANE RENDERER ---
  function updateDetailsPane() {
    updateTrashSelectionActions();

    if (selectedItems.length === 0) {
      // Hide the entire aside panel
      if (detailsAside) detailsAside.classList.add('details-aside--hidden');
      return;
    }
    
    // We do NOT show the aside panel automatically on normal selection changes now

    const first = selectedItems[0];
    const name = first.dataset.name;
    const type = first.dataset.type;
    const size = first.dataset.size;
    const updated = first.dataset.updated;
    const mime = first.dataset.mime || '';
    const ext = first.dataset.ext || '';
    const id = first.dataset.id;

    // Fill elements in details panel
    const detailName = document.getElementById('detail-name');
    const detailIcon = document.getElementById('detail-panel-icon');
    const detailType = document.getElementById('detail-type');
    const detailSize = document.getElementById('detail-size');
    const detailModified = document.getElementById('detail-modified');
    
    if (detailName) detailName.textContent = name;
    if (detailType) detailType.textContent = type === 'folder' ? 'Folder' : mime || 'Unknown';
    if (detailSize) detailSize.textContent = type === 'folder' ? '-' : formatBytes(size);
    if (detailModified) detailModified.textContent = updated;

    // Dynamically set the detail panel icon based on type/mime/extension
    if (detailIcon) {
      let iconClass = 'bi-file-earmark-text'; // default
      if (type === 'folder') {
        iconClass = 'bi-folder-fill';
      } else if (mime.startsWith('image/')) {
        iconClass = 'bi-file-image-fill';
      } else if (mime === 'application/pdf' || ext === 'pdf') {
        iconClass = 'bi-file-pdf-fill';
      } else if (['doc', 'docx'].includes(ext)) {
        iconClass = 'bi-file-word-fill';
      } else if (['xls', 'xlsx', 'csv', 'ods'].includes(ext)) {
        iconClass = 'bi-file-excel-fill';
      } else if (['js', 'ts', 'html', 'css', 'json', 'sql'].includes(ext)) {
        iconClass = 'bi-file-code-fill';
      } else if (ext === 'md') {
        iconClass = 'bi-markdown-fill';
      } else if (mime.startsWith('audio/')) {
        iconClass = 'bi-file-music-fill';
      } else if (mime.startsWith('video/')) {
        iconClass = 'bi-file-play-fill';
      } else if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) {
        iconClass = 'bi-file-zip-fill';
      } else if (['ai', 'eps'].includes(ext)) {
        iconClass = 'bi-vector-pen';
      } else if (['psd', 'psb'].includes(ext)) {
        iconClass = 'bi-layers-fill';
      }
      // Remove all existing bi-* icon classes and set the new one
      detailIcon.className = detailIcon.className.replace(/bi-[\w-]+/g, '').trim();
      detailIcon.classList.add(iconClass);
    }
    
    // Set up button actions dynamically based on selected ID/Type
    const deleteBtn = document.getElementById('detail-delete-btn');
    const starBtn = document.getElementById('detail-star-btn');
    const renameBtn = document.getElementById('detail-rename-btn');
    const shareBtn = document.getElementById('detail-share-btn');
    const moveBtn = document.getElementById('detail-move-btn');
    const downloadBtn = document.getElementById('detail-download-btn');
    const versionsBtn = document.getElementById('detail-versions-btn');

    // Display versions button only for files
    if (versionsBtn) {
      if (type === 'file') versionsBtn.classList.remove('hidden');
      else versionsBtn.classList.add('hidden');
    }

    if (deleteBtn) {
      const deleteLabel = isTrashTab ? 'Delete permanently' : 'Move to Trash';
      deleteBtn.dataset.tooltip = deleteLabel;
      deleteBtn.setAttribute('aria-label', deleteLabel);
    }
  }

  function formatBytes(bytes) {
    if (!bytes || bytes == 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  }

  // --- BOX DRAG SELECTION ---
  const gridContainer = itemsGridContainer;
  if (gridContainer) {
    gridContainer.addEventListener('pointerdown', event => {
      // Selected items retain native drag-and-drop for moving into folders.
      if (event.button !== 0 || event.pointerType === 'touch' ||
          event.target.closest('.grid-item.selected, a, button, input, select, textarea, label, [role="menu"], #custom-context-menu, #empty-space-context-menu')) return;
      event.preventDefault();
      contextMenu.classList.add('hidden');
      emptySpaceContextMenu.classList.add('hidden');
      const bounds = gridContainer.getBoundingClientRect();
      const start = { x: event.clientX - bounds.left + gridContainer.scrollLeft, y: event.clientY - bounds.top + gridContainer.scrollTop };
      const pointer = { x: event.clientX, y: event.clientY };
      const previous = new Set(selectedItems);
      const additive = event.ctrlKey || event.metaKey || event.shiftKey;
      let box, frame, lastFrame;
      document.body.classList.add('is-box-selecting');
      window.getSelection()?.removeAllRanges();
      const draw = () => {
        if (!box) return;
        const viewport = gridContainer.getBoundingClientRect();
        const anchorX = start.x + viewport.left - gridContainer.scrollLeft;
        const anchorY = start.y + viewport.top - gridContainer.scrollTop;
        const left = Math.min(anchorX, pointer.x), top = Math.min(anchorY, pointer.y);
        const right = Math.max(anchorX, pointer.x), bottom = Math.max(anchorY, pointer.y);
        Object.assign(box.style, { left: `${left}px`, top: `${top}px`, width: `${right-left}px`, height: `${bottom-top}px` });
        const next = [];
        items.forEach(item => {
          const rect = item.getBoundingClientRect();
          const hit = rect.width > 0 && rect.height > 0 && rect.left < right && rect.right > left && rect.top < bottom && rect.bottom > top;
          const selected = hit || (additive && previous.has(item));
          item.classList.toggle('selected', selected);
          if (selected) next.push(item);
        });
        if (next.length !== selectedItems.length || next.some((item, i) => item !== selectedItems[i])) {
          selectedItems = next;
          updateDetailsPane();
        }
      };
      const autoScroll = time => {
        const elapsed = Math.min(32, lastFrame === undefined ? 16 : time - lastFrame);
        lastFrame = time;
        const viewport = gridContainer.getBoundingClientRect();
        // The dashboard can grow with the document instead of scrolling inside
        // the grid. Use the visible edge, not the off-screen end of the grid.
        const top = Math.max(0, viewport.top);
        const bottom = Math.min(window.innerHeight, viewport.bottom);
        const edge = Math.min(96, Math.max(1, (bottom - top) / 3));
        const direction = pointer.y > bottom - edge
          ? Math.min(1, (pointer.y - bottom + edge) / edge)
          : pointer.y < top + edge ? -Math.min(1, (top + edge - pointer.y) / edge) : 0;
        if (direction) {
          const distance = direction * elapsed * 0.9;
          let scrolled = false;
          for (let scroller = gridContainer; scroller && scroller !== document.body; scroller = scroller.parentElement) {
            if (scroller.scrollHeight <= scroller.clientHeight) continue;
            if (!/(auto|scroll)/.test(window.getComputedStyle(scroller).overflowY)) continue;
            const before = scroller.scrollTop;
            scroller.scrollTop += distance;
            if (scroller.scrollTop !== before) { scrolled = true; break; }
          }
          if (!scrolled) window.scrollBy({ top: distance, behavior: 'instant' });
        }
        draw();
        frame = window.requestAnimationFrame(autoScroll);
      };
      const move = e => {
        pointer.x = e.clientX; pointer.y = e.clientY;
        if (!box && Math.hypot(pointer.x - event.clientX, pointer.y - event.clientY) < 5) return;
        e.preventDefault();
        if (!box) {
          box = document.createElement('div'); box.className = 'selection-box'; document.body.append(box);
          frame = window.requestAnimationFrame(autoScroll);
        }
        draw();
      };
      const finish = () => {
        window.cancelAnimationFrame(frame);
        document.body.classList.remove('is-box-selecting');
        if (box) {
          box.remove(); justDragged = true;
          setTimeout(() => { justDragged = false; }, 0);
        }
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        window.removeEventListener('blur', finish);
        window.removeEventListener('scroll', draw, true);
      };
      window.addEventListener('pointermove', move, { passive: false });
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
      window.addEventListener('blur', finish);
      window.addEventListener('scroll', draw, { passive: true, capture: true });
    });
  }

  // --- CHUNKED FILE UPLOADER SYSTEM ---
  const LEGACY_CHUNK_SIZE = 5 * 1024 * 1024;
  const CHUNK_SIZE = 8 * 1024 * 1024;
  const uploadInput = document.getElementById('upload-input');
  const uploadProgressModal = document.getElementById('upload-progress-modal');
  const uploadProgressText = document.getElementById('upload-progress-text');
  const uploadProgressBar = document.getElementById('upload-progress-bar');
  const uploadProgressDetails = document.getElementById('upload-progress-details');
  const uploadProgressCloseBtn = document.getElementById('upload-progress-close-btn');
  const uploadProgressPauseBtn = document.getElementById('upload-progress-pause-btn');
  const uploadProgressToggleBtn = document.getElementById('upload-progress-toggle-btn');
  const uploadProgressBody = document.getElementById('upload-progress-body');
  const uploadQueueList = document.getElementById('upload-queue-list');
  const isConstrainedConnection = /(^|-)2g|3g/.test(navigator.connection?.effectiveType || '');
  const CHUNK_UPLOAD_CONCURRENCY = isConstrainedConnection ? 2 : Math.max(2, Math.min(4, navigator.hardwareConcurrency || 4));
  const FILE_UPLOAD_CONCURRENCY = isConstrainedConnection ? 1 : 2;
  const CHUNK_REQUEST_TIMEOUT_MS = 120 * 1000;
  const MAX_RENDERED_UPLOAD_ROWS = 100;
  const MAX_PENDING_UPLOAD_RECORDS = 400;
  let lastProgressUpdateAt = 0;
  let uploadSessionController = null;
  let uploadInProgress = false;
  let uploadCancelled = false;
  let uploadPaused = false;
  let uploadPauseReason = null;
  let uploadResumeWaiters = [];
  let reconnectTimer = null;
  const uploadRateTracker = createRecentUploadRateTracker();
  let uploadSummaryTimer = null;
  let uploadQueue = [];
  const uploadQueueByFile = new Map();
  const activeUploadIds = new Set();
  const activeUploadRequestControllers = new Set();
  const uploadIdentityByFile = new Map();
  const PENDING_UPLOADS_KEY = 'harbor-drive-pending-uploads-v1';
  let restoredUploadPollTimer = null;
  let restoredUploadPollGeneration = 0;
  let restoredStreamingUploadsActive = false;
  const restoredUploadItemsById = new Map();
  let uploadNavigationLocked = false;
  let lastBlockedNavigationNoticeAt = 0;
  let uploadListingDirty = false;
  let uploadListingRefreshTimer = null;

  function scheduleUploadListingRefresh() {
    if (!uploadListingDirty || uploadListingRefreshTimer !== null) return;
    uploadListingRefreshTimer = setTimeout(() => {
      uploadListingRefreshTimer = null;
      // Never interrupt a transfer, including one started after this timer.
      if (uploadInProgress || hasRefreshSensitiveUploads()) return;
      window.location.reload();
    }, 250);
  }

  function markUploadAvailable() {
    uploadListingDirty = true;
    scheduleUploadListingRefresh();
  }

  window.addEventListener('harbor:upload-synced', event => {
    const uploadId = event.detail?.uploadId;
    if (!uploadId) return;
    removePendingUploadIds([uploadId]);
    markUploadAvailable();
  });

  function hasRefreshSensitiveUploads() {
    const currentTransferActive = uploadInProgress && uploadQueue.some(item =>
      ['queued', 'uploading', 'paused'].includes(item.status)
    );
    return currentTransferActive || restoredStreamingUploadsActive;
  }

  function syncUploadNavigationLock() {
    scheduleUploadListingRefresh();
    const locked = hasRefreshSensitiveUploads();
    if (locked === uploadNavigationLocked) return;
    uploadNavigationLocked = locked;
    document.querySelectorAll('a[href]').forEach(anchor => {
      if (locked) {
        anchor.dataset.uploadNavigationLocked = 'true';
        anchor.setAttribute('aria-disabled', 'true');
      } else if (anchor.dataset.uploadNavigationLocked === 'true') {
        delete anchor.dataset.uploadNavigationLocked;
        anchor.removeAttribute('aria-disabled');
      }
    });
  }

  function explainBlockedNavigation() {
    if (Date.now() - lastBlockedNavigationNoticeAt < 1000) return;
    lastBlockedNavigationNoticeAt = Date.now();
    window.showDriveToast?.(
      'Navigation is locked while files are transferring. Cancel the upload or wait for it to finish.',
      'warning',
      6500
    );
  }

  document.addEventListener('keydown', event => {
    const refreshShortcut = event.key === 'F5' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'r');
    if (!refreshShortcut || !hasRefreshSensitiveUploads()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    explainBlockedNavigation();
  }, true);

  document.addEventListener('click', event => {
    if (!hasRefreshSensitiveUploads()) return;
    const anchor = event.target.closest?.('a[href]');
    if (!anchor || anchor.hasAttribute('download')) return;
    try {
      const destination = new URL(anchor.href, window.location.href);
      const isHashOnlyNavigation = destination.origin === window.location.origin &&
        destination.pathname === window.location.pathname &&
        destination.search === window.location.search &&
        destination.hash && destination.hash !== window.location.hash;
      if (isHashOnlyNavigation) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      explainBlockedNavigation();
    } catch {
      event.preventDefault();
      event.stopImmediatePropagation();
      explainBlockedNavigation();
    }
  }, true);

  document.addEventListener('submit', event => {
    if (!hasRefreshSensitiveUploads()) return;
    // Dialog submissions only close the dialog; they do not leave the page.
    const method = event.submitter?.getAttribute('formmethod') ?? event.target.getAttribute('method');
    if (method?.toLowerCase() === 'dialog' && event.target.closest('dialog')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    explainBlockedNavigation();
  }, true);

  if ('navigation' in window) {
    window.navigation.addEventListener('navigate', event => {
      if (!hasRefreshSensitiveUploads()) return;
      try {
        const destination = new URL(event.destination.url);
        const isHashOnlyNavigation = destination.origin === window.location.origin &&
          destination.pathname === window.location.pathname &&
          destination.search === window.location.search &&
          destination.hash && destination.hash !== window.location.hash;
        if (isHashOnlyNavigation) return;
      } catch {
        // Unknown destinations remain locked while the transfer is active.
      }
      if (event.cancelable) {
        event.preventDefault();
        explainBlockedNavigation();
      }
    });
  }

  window.addEventListener('beforeunload', event => {
    if (!hasRefreshSensitiveUploads()) return;
    event.preventDefault();
    event.returnValue = '';
  });

  if (uploadProgressCloseBtn) {
    uploadProgressCloseBtn.addEventListener('click', async (e) => {
      if (!uploadInProgress) {
        const discardable = Array.from(restoredUploadItemsById.entries())
          .filter(([, restored]) => ['paused', 'failed'].includes(uploadQueueByFile.get(restored.file)?.status));
        if (discardable.length === 0) {
          uploadProgressModal?.classList.add('hidden');
          return;
        }

        e.preventDefault();
        e.stopImmediatePropagation();
        const shouldDiscard = await confirm(
          `Discard ${discardable.length} paused upload${discardable.length === 1 ? '' : 's'}? Temporary chunks will be removed.`
        );
        if (!shouldDiscard) return;

        const uploadIds = discardable.map(([uploadId]) => uploadId);
        removePendingUploadIds(uploadIds);
        restoredUploadPollGeneration += 1;
        clearTimeout(restoredUploadPollTimer);
        uploadProgressText.textContent = 'Discarding paused uploads...';
        updateProgress(0, 'Removing temporary chunks', { force: true });
        await window.harborPwa?.cancelUploads(uploadIds);
        await fetch('/api/upload/cancel', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-csrf-token': csrfToken
          },
          body: JSON.stringify({ uploadIds })
        }).catch(err => console.warn('Paused upload cleanup failed:', err));

        discardable.forEach(([uploadId, restored]) => {
          restoredUploadItemsById.delete(uploadId);
          uploadQueueByFile.get(restored.file)?.row?.remove();
          uploadQueueByFile.delete(restored.file);
          uploadQueue = uploadQueue.filter(item => item.file !== restored.file);
        });
        restoredStreamingUploadsActive = false;
        syncUploadNavigationLock();
        uploadProgressModal?.classList.add('hidden');
        return;
      }

      e.preventDefault();
      e.stopImmediatePropagation();
      const canStillCancelTransfer = uploadQueue.some(item => ['queued', 'uploading', 'paused'].includes(item.status));
      if (!canStillCancelTransfer) {
        uploadProgressModal?.classList.add('hidden');
        return;
      }
      const shouldCancel = await confirm('Cancel the current upload? Uploaded temporary chunks will be removed.');
      if (!shouldCancel) return;

      await cancelActiveUpload();
    }, true);
  }

  if (uploadProgressPauseBtn) {
    uploadProgressPauseBtn.addEventListener('click', () => {
      if (!uploadInProgress) return;
      if (!uploadQueue.some(item => ['queued', 'uploading', 'paused'].includes(item.status))) return;
      if (uploadPaused) {
        resumeUpload();
      } else {
        pauseUpload('Paused by you', 'manual');
      }
    });
  }

  window.addEventListener('offline', () => {
    if (uploadInProgress && !uploadCancelled) {
      pauseUpload('Connection lost. Waiting to reconnect', 'network');
    }
  });

  window.addEventListener('online', () => {
    if (uploadInProgress && uploadPaused && uploadPauseReason === 'network') {
      resumeUpload();
    }
  });

  if (uploadProgressToggleBtn && uploadProgressBody) {
    uploadProgressToggleBtn.addEventListener('click', () => {
      const isCollapsed = uploadProgressBody.classList.toggle('hidden');
      const icon = uploadProgressToggleBtn.querySelector('i');
      if (icon) {
        icon.className = `bi ${isCollapsed ? 'bi-chevron-up' : 'bi-chevron-down'} text-base`;
      }
      uploadProgressToggleBtn.title = isCollapsed ? 'Expand upload list' : 'Collapse upload list';
    });
  }

  function createRecentUploadRateTracker(windowMs = 30000) {
    let samples = [];
    return {
      reset() { samples = []; },
      sample(bytes, now = Date.now()) {
        const last = samples[samples.length - 1];
        // Resuming/reconciling server markers can move the byte count backwards.
        // Never include that correction or a prior session in the new rate.
        if (last && (bytes < last.bytes || now < last.time)) samples = [];
        if (samples.length && now === samples[samples.length - 1].time) {
          samples[samples.length - 1].bytes = bytes;
        } else {
          samples.push({ time: now, bytes });
        }
        const cutoff = now - windowMs;
        while (samples.length > 2 && samples[1].time <= cutoff) samples.shift();
        let baseline = samples[0];
        if (baseline.time < cutoff && samples.length > 1) {
          const next = samples[1];
          const fraction = (cutoff - baseline.time) / (next.time - baseline.time);
          baseline = { time: cutoff, bytes: baseline.bytes + fraction * (next.bytes - baseline.bytes) };
        }
        const elapsed = now - baseline.time;
        if (elapsed < 3000) return null;
        return Math.max(0, bytes - baseline.bytes) / (elapsed / 1000);
      }
    };
  }

  function startUploadSession() {
    restoredUploadPollGeneration += 1;
    clearTimeout(restoredUploadPollTimer);
    restoredUploadPollTimer = null;
    restoredStreamingUploadsActive = false;
    restoredUploadItemsById.clear();
    uploadSessionController = new AbortController();
    uploadInProgress = true;
    uploadCancelled = false;
    uploadPaused = false;
    uploadPauseReason = null;
    uploadResumeWaiters = [];
    uploadRateTracker.reset();
    clearInterval(uploadSummaryTimer);
    // Sample idle periods too: a stalled request must not retain its last fast
    // rate indefinitely just because it stops emitting progress messages.
    uploadSummaryTimer = setInterval(() => updateUploadSummary(), 1000);
    uploadQueue = [];
    uploadQueueByFile.clear();
    activeUploadIds.clear();
    activeUploadRequestControllers.forEach(controller => controller.abort());
    activeUploadRequestControllers.clear();
    uploadIdentityByFile.clear();
    updatePauseButton();
    uploadProgressPauseBtn?.classList.remove('hidden');
    if (uploadProgressCloseBtn) {
      uploadProgressCloseBtn.title = 'Cancel upload';
      uploadProgressCloseBtn.setAttribute('aria-label', 'Cancel upload');
    }
    if (uploadQueueList) uploadQueueList.replaceChildren();
  }

  function finishUploadSession() {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
    uploadSessionController = null;
    uploadInProgress = false;
    uploadCancelled = false;
    uploadPaused = false;
    uploadPauseReason = null;
    uploadResumeWaiters.splice(0).forEach(resolve => resolve());
    uploadRateTracker.reset();
    clearInterval(uploadSummaryTimer);
    uploadSummaryTimer = null;
    activeUploadIds.clear();
    activeUploadRequestControllers.forEach(controller => controller.abort());
    activeUploadRequestControllers.clear();
    uploadIdentityByFile.clear();
    updatePauseButton();
    syncUploadNavigationLock();
  }

  async function cancelActiveUpload() {
    uploadCancelled = true;
    uploadSessionController?.abort();
    uploadResumeWaiters.splice(0).forEach(resolve => resolve());
    uploadProgressText.textContent = 'Cancelling upload...';
    updateProgress(0, 'Removing temporary chunks...', { force: true });

    const uploadIds = Array.from(activeUploadIds);
    // Make cancellation durable before waiting on the service worker/server.
    // Otherwise a refresh can resurrect these records as paused uploads.
    removePendingUploadIds(uploadIds);
    uploadQueue.forEach(item => uploadIdentityByFile.delete(item.file));
    await cleanupActiveUploadChunks(uploadIds);
    finishUploadSession();
    if (uploadProgressModal) uploadProgressModal.classList.add('hidden');
    if (uploadInput) uploadInput.value = '';
  }

  function updatePauseButton() {
    if (!uploadProgressPauseBtn) return;
    const icon = uploadProgressPauseBtn.querySelector('i');
    if (uploadPaused) {
      uploadProgressPauseBtn.title = 'Resume upload';
      uploadProgressPauseBtn.setAttribute('aria-label', 'Resume upload');
      if (icon) icon.className = 'bi bi-play-fill text-lg';
    } else {
      uploadProgressPauseBtn.title = 'Pause upload';
      uploadProgressPauseBtn.setAttribute('aria-label', 'Pause upload');
      if (icon) icon.className = 'bi bi-pause-fill text-lg';
    }
  }

  function pauseUpload(message, reason = 'manual') {
    if (!uploadInProgress || uploadCancelled) return;
    uploadPaused = true;
    uploadPauseReason = reason;
    uploadRateTracker.reset();
    activeUploadRequestControllers.forEach(controller => controller.abort());
    window.harborPwa?.pauseUploads(Array.from(activeUploadIds));
    clearTimeout(reconnectTimer);
    reconnectTimer = null;

    uploadQueue.forEach(item => {
      if (item.status === 'uploading' || item.status === 'queued') {
        item.statusBeforePause = item.status;
        setUploadItemState(item.file, 'paused', item.progress);
      }
    });

    if (uploadProgressText) uploadProgressText.textContent = 'Upload paused';
    updateProgress(getAggregateUploadPercent(), message, { force: true });
    updatePauseButton();

    if (reason === 'network') {
      reconnectTimer = setTimeout(() => {
        if (uploadInProgress && uploadPaused && uploadPauseReason === 'network' && navigator.onLine) {
          resumeUpload();
        }
      }, 5000);
    }
  }

  function resumeUpload() {
    if (!uploadInProgress || !uploadPaused) return;
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
    uploadPaused = false;
    uploadPauseReason = null;
    uploadRateTracker.reset();
    window.harborPwa?.resumeUploads(Array.from(activeUploadIds));

    uploadQueue.forEach(item => {
      if (item.status === 'paused') {
        setUploadItemState(item.file, item.statusBeforePause || 'uploading', item.progress);
        item.statusBeforePause = null;
      }
    });

    updatePauseButton();
    const waiters = uploadResumeWaiters.splice(0);
    waiters.forEach(resolve => resolve());
    updateUploadSummary({ force: true });
  }

  async function waitForUploadResume() {
    while (uploadPaused && !uploadCancelled) {
      await new Promise(resolve => uploadResumeWaiters.push(resolve));
    }
    if (uploadCancelled) throw new Error('Upload cancelled');
  }

  function isNetworkError(err) {
    return err instanceof TypeError ||
      err?.name === 'UploadTimeoutError' ||
      err?.message === 'Failed to fetch' ||
      /network|fetch|timed out/i.test(err?.message || '');
  }

  async function fetchWithConnectionRecovery(url, options) {
    while (true) {
      await waitForUploadResume();
      const timeoutController = new AbortController();
      activeUploadRequestControllers.add(timeoutController);
      const timeoutId = setTimeout(() => timeoutController.abort(), CHUNK_REQUEST_TIMEOUT_MS);
      const externalSignal = options?.signal;
      const relayAbort = () => timeoutController.abort();
      externalSignal?.addEventListener('abort', relayAbort, { once: true });
      try {
        return await fetch(url, { ...options, signal: timeoutController.signal });
      } catch (err) {
        if (uploadCancelled || externalSignal?.aborted) throw err;
        if (uploadPaused && err.name === 'AbortError') {
          await waitForUploadResume();
          continue;
        }
        if (err.name === 'AbortError' && timeoutController.signal.aborted) {
          err = Object.assign(new Error('The server did not respond before the upload request timed out'), {
            name: 'UploadTimeoutError'
          });
        }
        if (!isNetworkError(err)) throw err;

        pauseUpload(err.name === 'UploadTimeoutError'
          ? 'The server stopped responding. Retrying safely'
          : 'Connection lost. Waiting to reconnect', 'network');
        await waitForUploadResume();
      } finally {
        clearTimeout(timeoutId);
        activeUploadRequestControllers.delete(timeoutController);
        externalSignal?.removeEventListener('abort', relayAbort);
      }
    }
  }

  async function cleanupActiveUploadChunks(uploadIds = Array.from(activeUploadIds)) {
    if (uploadIds.length > 0) {
      await window.harborPwa?.cancelUploads(uploadIds);
      await fetch('/api/upload/cancel', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-csrf-token': csrfToken
        },
        body: JSON.stringify({ uploadIds })
      }).catch(err => console.warn('Upload cleanup failed:', err));
    }
    uploadQueue.forEach(item => clearUploadIdentity(item.file));
    activeUploadIds.clear();
  }

  async function finishFailedUpload(err, message) {
    const wasCancelled = uploadCancelled || err?.name === 'AbortError' || err?.message === 'Upload cancelled';
    if (!wasCancelled) {
      uploadSessionController?.abort();
      console.error(err);
      if (message && !err?.uploadAlertShown) {
        alert(message);
      }
    }

    finishUploadSession();
    if (wasCancelled && uploadProgressModal) uploadProgressModal.classList.add('hidden');
  }

  function formatUploadDuration(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return 'Calculating time left';
    if (seconds < 60) return `${Math.max(1, Math.ceil(seconds))} sec left`;

    const minutes = Math.ceil(seconds / 60);
    if (minutes < 60) return `${minutes} min left`;

    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;
    return remainingMinutes > 0
      ? `${hours} hr ${remainingMinutes} min left`
      : `${hours} hr left`;
  }

  function roundUploadPercent(value) {
    const percent = Math.max(0, Math.min(Number(value) || 0, 100));
    if (percent > 0 && percent < 1) return Math.round(percent * 100) / 100;
    if (percent < 10) return Math.round(percent * 10) / 10;
    return Math.round(percent);
  }

  function formatUploadPercent(value) {
    const percent = roundUploadPercent(value);
    if (percent > 0 && percent < 1) return `${percent.toFixed(2)}%`;
    if (percent < 10 && !Number.isInteger(percent)) return `${percent.toFixed(1)}%`;
    return `${percent}%`;
  }

  function getUploadFileIcon(file) {
    const extension = file.name.split('.').pop()?.toLowerCase() || '';
    if (file.type.startsWith('video/')) return 'bi-file-earmark-play-fill text-red-500';
    if (file.type.startsWith('image/')) return 'bi-file-earmark-image-fill text-blue-500';
    if (file.type.startsWith('audio/')) return 'bi-file-earmark-music-fill text-pink-500';
    if (extension === 'pdf') return 'bi-file-earmark-pdf-fill text-red-500';
    if (['doc', 'docx'].includes(extension)) return 'bi-file-earmark-word-fill text-blue-600';
    if (['xls', 'xlsx', 'csv'].includes(extension)) return 'bi-file-earmark-excel-fill text-green-600';
    return 'bi-file-earmark-fill text-gray-500';
  }

  function prepareUploadQueue(files) {
    uploadQueue = files.map((file, index) => ({
      id: `upload-item-${index}`,
      file,
      status: 'queued',
      progress: 0,
      uploadedBytes: 0,
      row: null,
      statusIcon: null,
      progressText: null,
      progressBar: null
    }));

    uploadQueueByFile.clear();
    uploadQueue.forEach(item => uploadQueueByFile.set(item.file, item));
    renderUploadQueue();
    updateUploadSummary({ force: true });
    syncUploadNavigationLock();
  }

  function renderUploadQueue() {
    if (!uploadQueueList) return;
    uploadQueueList.replaceChildren();

    const renderedItems = uploadQueue.slice(0, MAX_RENDERED_UPLOAD_ROWS);
    renderedItems.forEach(item => {
      const row = document.createElement('div');
      row.className = 'flex items-center gap-3 px-4 py-2.5 min-h-14 text-gray-400';

      const fileIcon = document.createElement('i');
      fileIcon.className = `bi ${getUploadFileIcon(item.file)} text-lg shrink-0`;

      const details = document.createElement('div');
      details.className = 'min-w-0 flex-1';

      const name = document.createElement('div');
      name.className = 'text-sm font-medium truncate';
      name.textContent = item.file.name;

      const progressTrack = document.createElement('div');
      progressTrack.className = 'h-1 bg-gray-100 rounded-full overflow-hidden mt-1.5 hidden';

      const progressBar = document.createElement('div');
      progressBar.className = 'h-full bg-brand-teal transition-[width] duration-150 ease-out';
      progressBar.style.width = '0%';
      progressTrack.appendChild(progressBar);

      details.append(name, progressTrack);

      const status = document.createElement('div');
      status.className = 'w-12 shrink-0 text-right text-[11px] font-semibold text-gray-400';
      status.textContent = 'Queued';

      row.append(fileIcon, details, status);
      uploadQueueList.appendChild(row);

      item.row = row;
      item.statusIcon = status;
      item.progressText = progressTrack;
      item.progressBar = progressBar;
    });

    const hiddenCount = uploadQueue.length - renderedItems.length;
    if (hiddenCount > 0) {
      const summaryRow = document.createElement('div');
      summaryRow.className = 'px-4 py-3 text-xs font-semibold text-gray-500 bg-gray-50 border-t border-gray-100';
      summaryRow.textContent = `${hiddenCount} more file${hiddenCount === 1 ? '' : 's'} queued`;
      uploadQueueList.appendChild(summaryRow);
    }
  }

  function setUploadItemState(file, status, progress = 0, { deferSummary = false } = {}) {
    const item = uploadQueueByFile.get(file);
    if (!item) return;

    if (uploadPaused && status === 'uploading') {
      item.statusBeforePause = 'uploading';
      status = 'paused';
    }

    item.status = status;
    item.progress = Math.max(0, Math.min(progress, 100));
    item.uploadedBytes = Math.round((item.progress / 100) * file.size);

    if (!item.row) {
      if (!deferSummary) updateUploadSummary();
      syncUploadNavigationLock();
      return;
    }

    item.row.classList.toggle('text-gray-400', status === 'queued');
    item.row.classList.toggle('text-gray-800', status !== 'queued');
    item.progressText.classList.toggle('hidden', !['uploading', 'paused'].includes(status));
    item.progressBar.style.width = `${item.progress}%`;

    if (status === 'queued') {
      item.statusIcon.className = 'w-12 shrink-0 text-right text-[11px] font-semibold text-gray-400';
      item.statusIcon.textContent = 'Queued';
    } else if (status === 'uploading') {
      item.statusIcon.className = 'w-12 shrink-0 text-right text-[11px] font-semibold text-brand-teal';
      item.statusIcon.textContent = formatUploadPercent(item.progress);
    } else if (status === 'paused') {
      item.statusIcon.className = 'w-14 shrink-0 text-right text-[11px] font-semibold text-amber-700';
      item.statusIcon.textContent = 'Paused';
    } else if (status === 'finalizing') {
      item.statusIcon.className = 'w-16 shrink-0 text-right text-[11px] font-semibold text-brand-teal';
      item.statusIcon.textContent = 'Finalizing';
    } else if (status === 'complete') {
      item.statusIcon.className = 'w-8 shrink-0 flex justify-end text-green-600';
      item.statusIcon.innerHTML = '<i class="bi bi-check-circle-fill text-xl"></i>';
    } else if (status === 'failed') {
      item.statusIcon.className = 'w-8 shrink-0 flex justify-end text-red-500';
      item.statusIcon.innerHTML = '<i class="bi bi-exclamation-circle-fill text-xl"></i>';
    }

    if (!deferSummary) updateUploadSummary();
    syncUploadNavigationLock();
  }

  function getAggregateUploadPercent() {
    if (uploadQueue.length === 0) return 0;
    const totalBytes = uploadQueue.reduce((sum, item) => sum + item.file.size, 0);
    const uploadedBytes = uploadQueue.reduce((sum, item) => sum + item.uploadedBytes, 0);
    return totalBytes > 0 ? roundUploadPercent((uploadedBytes / totalBytes) * 100) : 100;
  }

  function updateUploadSummary({ force = false } = {}) {
    if (uploadQueue.length === 0) return;

    const totalBytes = uploadQueue.reduce((sum, item) => sum + item.file.size, 0);
    const uploadedBytes = uploadQueue.reduce((sum, item) => sum + item.uploadedBytes, 0);
    const completed = uploadQueue.filter(item => item.status === 'complete').length;
    const failed = uploadQueue.filter(item => item.status === 'failed').length;
    const finalizing = uploadQueue.filter(item => item.status === 'finalizing').length;
    const paused = uploadQueue.filter(item => item.status === 'paused').length;
    const percent = totalBytes > 0 ? roundUploadPercent((uploadedBytes / totalBytes) * 100) : 100;

    const bytesPerSecond = uploadPaused || paused > 0
      ? null
      : uploadRateTracker.sample(uploadedBytes);

    if (uploadProgressText) {
      if (uploadPaused || paused > 0) {
        uploadProgressText.textContent = 'Upload paused';
      } else if (completed === uploadQueue.length) {
        uploadProgressText.textContent = `${completed} upload${completed === 1 ? '' : 's'} complete`;
      } else if (failed > 0) {
        uploadProgressText.textContent = `${failed} upload${failed === 1 ? '' : 's'} failed`;
      } else if (finalizing > 0 && completed + finalizing === uploadQueue.length) {
        uploadProgressText.textContent = `Finalizing ${finalizing} upload${finalizing === 1 ? '' : 's'}`;
      } else {
        uploadProgressText.textContent = `Uploading ${uploadQueue.length} item${uploadQueue.length === 1 ? '' : 's'}`;
      }
    }

    let detailText = 'Calculating time left';
    if (uploadPaused || paused > 0) {
      detailText = uploadPauseReason === 'network'
        ? 'Connection lost. Waiting to reconnect'
        : 'Select Resume to continue';
    } else if (finalizing > 0 && completed + finalizing === uploadQueue.length) {
      detailText = 'Completing upload';
    } else if (uploadedBytes < totalBytes && bytesPerSecond > 0) {
      detailText = `${formatUploadDuration((totalBytes - uploadedBytes) / bytesPerSecond)} - ${formatBytes(bytesPerSecond)}/s`;
    } else if (uploadedBytes < totalBytes && bytesPerSecond === 0) {
      detailText = 'Waiting for upload progress - 0 B/s';
    } else if (completed === uploadQueue.length) {
      detailText = 'All uploads finished';
    }

    updateProgress(percent, detailText, { force });
  }

  function getPendingUploads() {
    try {
      return JSON.parse(localStorage.getItem(PENDING_UPLOADS_KEY) || '{}');
    } catch {
      return {};
    }
  }

  function savePendingUploads(pendingUploads) {
    try {
      const entries = Object.entries(pendingUploads)
        .sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0))
        .slice(0, MAX_PENDING_UPLOAD_RECORDS);
      localStorage.setItem(PENDING_UPLOADS_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch (err) {
      console.warn('Upload resume metadata could not be saved:', err);
    }
  }

  function updatePendingUploadProgress(uploadId, percent) {
    const nextPercent = Math.max(0, Math.min(Number(percent) || 0, 100));
    const pendingUploads = getPendingUploads();
    let changed = false;
    Object.values(pendingUploads).forEach(record => {
      if (record?.uploadId !== uploadId || nextPercent <= (Number(record.progress) || 0)) return;
      record.progress = nextPercent;
      record.updatedAt = Date.now();
      changed = true;
    });
    if (changed) savePendingUploads(pendingUploads);
  }

  function getUploadFingerprint(file, folderId) {
    return md5(`${file.name}:${file.size}:${file.lastModified}:${folderId ?? ''}`);
  }

  function getOrCreateUploadIdentity(file, folderId) {
    const fingerprint = getUploadFingerprint(file, folderId);
    const pendingUploads = getPendingUploads();
    const existing = pendingUploads[fingerprint];
    const isNewUpload = !existing;
    const chunkSize = Number.isSafeInteger(Number(existing?.chunkSize)) && Number(existing.chunkSize) > 0
      ? Number(existing.chunkSize)
      : existing
        ? LEGACY_CHUNK_SIZE
        : CHUNK_SIZE;
    const uploadId = existing?.uploadId || (
      window.crypto?.randomUUID
        ? window.crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`
    );

    pendingUploads[fingerprint] = {
      uploadId,
      name: file.name,
      size: file.size,
      lastModified: file.lastModified,
      folderId: folderId ?? '',
      progress: Number(existing?.progress) || 0,
      chunkSize,
      updatedAt: Date.now()
    };
    savePendingUploads(pendingUploads);

    const identity = { fingerprint, uploadId, chunkSize, isNewUpload };
    uploadIdentityByFile.set(file, identity);
    return identity;
  }

  function clearUploadIdentity(file) {
    const identity = uploadIdentityByFile.get(file);
    if (!identity) return;
    const pendingUploads = getPendingUploads();
    delete pendingUploads[identity.fingerprint];
    savePendingUploads(pendingUploads);
    uploadIdentityByFile.delete(file);
  }

  function removePendingUploadFingerprint(fingerprint) {
    const pendingUploads = getPendingUploads();
    delete pendingUploads[fingerprint];
    savePendingUploads(pendingUploads);
  }

  function removePendingUploadIds(uploadIds) {
    const ids = new Set(uploadIds);
    if (ids.size === 0) return;
    const pendingUploads = getPendingUploads();
    let changed = false;
    Object.entries(pendingUploads).forEach(([fingerprint, record]) => {
      if (!ids.has(record?.uploadId)) return;
      delete pendingUploads[fingerprint];
      changed = true;
    });
    if (changed) savePendingUploads(pendingUploads);
  }

  async function fetchRestoredUploadStatus(uploadId) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(`/api/upload/status?uploadId=${encodeURIComponent(uploadId)}`, {
        signal: controller.signal,
        cache: 'no-store',
        credentials: 'same-origin'
      });
      if (!response.ok || response.redirected) throw new Error(`Status ${response.status}`);
      return await response.json();
    } finally {
      clearTimeout(timeoutId);
    }
  }

  async function enqueueRestoredFinalization(record, totalChunks) {
    const response = await fetch('/api/upload/complete', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-csrf-token': csrfToken
      },
      body: JSON.stringify({
        uploadId: record.uploadId,
        totalChunks,
        filename: record.name,
        fileSize: record.size,
        folderId: record.folderId,
        deferStats: false
      })
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || `Finalization status ${response.status}`);
    }
  }

  async function restorePendingUploadStatus() {
    if (uploadInProgress) return;

    const cutoff = Date.now() - (30 * 24 * 60 * 60 * 1000);
    const pendingEntries = Object.entries(getPendingUploads())
      .filter(([, record]) => record?.uploadId && record?.name && Number.isFinite(Number(record.size)))
      .filter(([fingerprint, record]) => {
        if ((record.updatedAt || 0) >= cutoff) return true;
        removePendingUploadFingerprint(fingerprint);
        return false;
      });
    if (pendingEntries.length === 0) return;

    const generation = ++restoredUploadPollGeneration;
    const restoredItems = pendingEntries.map(([fingerprint, record]) => ({
      fingerprint,
      record,
      file: {
        name: record.name,
        size: Number(record.size),
        lastModified: Number(record.lastModified) || 0,
        type: ''
      }
    }));

    let initialStreamingUploads = [];
    try {
      initialStreamingUploads = await window.harborPwa?.getStreamingUploads?.() || [];
    } catch {
      initialStreamingUploads = [];
    }
    const initialStreamingById = new Map(initialStreamingUploads.map(upload => [upload.uploadId, upload]));
    restoredStreamingUploadsActive = initialStreamingUploads.length > 0;

    prepareUploadQueue(restoredItems.map(item => item.file));
    restoredItems.forEach(({ record, file }) => {
      restoredUploadItemsById.set(record.uploadId, { record, file });
      const liveUpload = initialStreamingById.get(record.uploadId);
      const initialPercent = Math.max(Number(record.progress) || 0, Number(liveUpload?.percent) || 0);
      setUploadItemState(file, liveUpload ? (liveUpload.paused ? 'paused' : 'uploading') : 'paused', initialPercent, { deferSummary: true });
    });
    updateUploadSummary({ force: true });
    syncUploadNavigationLock();
    uploadProgressPauseBtn?.classList.add('hidden');
    if (uploadProgressCloseBtn) {
      uploadProgressCloseBtn.title = 'Discard paused uploads';
      uploadProgressCloseBtn.setAttribute('aria-label', 'Discard paused uploads');
    }

    const poll = async () => {
      if (generation !== restoredUploadPollGeneration || uploadInProgress) return;

      const pollItems = restoredItems.filter(item => !item.discarded);
      if (pollItems.length === 0) {
        restoredStreamingUploadsActive = false;
        restoredUploadItemsById.clear();
        uploadQueue = [];
        uploadQueueByFile.clear();
        uploadQueueList?.replaceChildren();
        uploadProgressModal?.classList.add('hidden');
        syncUploadNavigationLock();
        return;
      }

      let completed = 0;
      let processing = 0;
      let streaming = 0;
      let waitingForFile = 0;
      let failed = 0;
      let connectionErrors = 0;
      let activeStreamingUploads = [];
      try {
        activeStreamingUploads = await window.harborPwa?.getStreamingUploads?.() || [];
      } catch {
        activeStreamingUploads = [];
      }
      const streamingById = new Map(activeStreamingUploads.map(upload => [upload.uploadId, upload]));

      await runStatusChecks(pollItems, 6, async item => {
        const { record, file, fingerprint } = item;
        try {
          let status = await fetchRestoredUploadStatus(record.uploadId);
          const chunkSize = Number(record.chunkSize) || LEGACY_CHUNK_SIZE;
          const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));
          const uploadedChunks = new Set(status.uploadedChunks || []);

          if (!status.completed && !status.processing && !status.failed && uploadedChunks.size === totalChunks) {
            await enqueueRestoredFinalization(record, totalChunks);
            status = { ...status, processing: true };
          }

          if (status.completed) {
            completed += 1;
            if (!item.available) {
              item.available = true;
              markUploadAvailable();
            }
            setUploadItemState(file, 'complete', 100, { deferSummary: true });
            restoredUploadItemsById.delete(record.uploadId);
            removePendingUploadFingerprint(fingerprint);
          } else if (status.processing) {
            processing += 1;
            // The browser upload is complete once the file is safely staged.
            // Storage promotion is an internal server concern from this point.
            setUploadItemState(file, 'complete', 100, { deferSummary: true });
            window.harborPwa?.trackUpload({ uploadId: record.uploadId, filename: record.name });
          } else if (status.failed && !streamingById.has(record.uploadId)) {
            failed += 1;
            setUploadItemState(file, 'failed', 0, { deferSummary: true });
          } else if (uploadedChunks.size === 0 && !streamingById.has(record.uploadId)) {
            // No worker, receipt, or staged chunks means this browser record is
            // an orphan (normally a cancelled upload). Do not resurrect it.
            item.discarded = true;
            restoredUploadItemsById.delete(record.uploadId);
            removePendingUploadFingerprint(fingerprint);
            uploadQueueByFile.get(file)?.row?.remove();
            uploadQueueByFile.delete(file);
            uploadQueue = uploadQueue.filter(queueItem => queueItem.file !== file);
          } else {
            const serverPercent = Math.min(98, roundUploadPercent((uploadedChunks.size / totalChunks) * 98));
            const liveUpload = streamingById.get(record.uploadId);
            const currentPercent = uploadQueueByFile.get(file)?.progress || 0;
            const percent = Math.max(currentPercent, Number(record.progress) || 0, Number(liveUpload?.percent) || 0, serverPercent);
            updatePendingUploadProgress(record.uploadId, percent);
            if (liveUpload) {
              streaming += 1;
              setUploadItemState(file, liveUpload.paused ? 'paused' : 'uploading', percent, { deferSummary: true });
            } else {
              waitingForFile += 1;
              setUploadItemState(file, 'paused', percent, { deferSummary: true });
            }
          }
        } catch (err) {
          connectionErrors += 1;
          console.warn(`Could not restore upload status for ${record.name}:`, err);
        }
      });

      if (generation !== restoredUploadPollGeneration || uploadInProgress) return;
      const remainingItems = restoredItems.filter(item => !item.discarded);
      if (remainingItems.length === 0) {
        restoredStreamingUploadsActive = false;
        restoredUploadItemsById.clear();
        uploadQueue = [];
        uploadQueueByFile.clear();
        uploadQueueList?.replaceChildren();
        uploadProgressModal?.classList.add('hidden');
        syncUploadNavigationLock();
        return;
      }
      updateUploadSummary({ force: true });
      restoredStreamingUploadsActive = streaming > 0;
      syncUploadNavigationLock();
      const percent = getAggregateUploadPercent();
      if (completed === remainingItems.length) {
        restoredStreamingUploadsActive = false;
        syncUploadNavigationLock();
        uploadProgressModal?.classList.add('hidden');
        scheduleUploadListingRefresh();
        return;
      }

      const internalProcessingOnly = processing > 0
        && streaming === 0
        && waitingForFile === 0
        && failed === 0
        && connectionErrors === 0;
      if (internalProcessingOnly) {
        uploadProgressModal?.classList.add('hidden');
        restoredUploadPollTimer = setTimeout(poll, 1000);
        return;
      }

      uploadProgressModal?.classList.remove('hidden');

      if (streaming > 0) {
        uploadProgressText.textContent = `Uploading ${streaming} file${streaming === 1 ? '' : 's'}`;
      } else if (waitingForFile > 0) {
        uploadProgressText.textContent = `${waitingForFile} upload${waitingForFile === 1 ? '' : 's'} paused after refresh`;
      } else if (failed > 0) {
        uploadProgressText.textContent = `${failed} upload${failed === 1 ? '' : 's'} need attention`;
      } else {
        uploadProgressText.textContent = 'Checking uploads';
      }

      let details = 'Upload complete';
      if (streaming > 0) details = 'Uploading files';
      if (waitingForFile > 0) details = 'Reselect the same file to resume from the saved percentage';
      if (connectionErrors > 0) details = 'Could not reach the server; checking again automatically';
      updateProgress(percent, details, { force: true });

      restoredUploadPollTimer = setTimeout(poll, processing > 0 ? 1000 : 5000);
    };

    await poll();
  }

  async function runStatusChecks(items, concurrency, worker) {
    let nextIndex = 0;
    const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (nextIndex < items.length) {
        const index = nextIndex++;
        await worker(items[index], index);
      }
    });
    await Promise.all(workers);
  }

  window.addEventListener('harbor:upload-progress', event => {
    const uploadId = event.detail?.uploadId;
    const restoredItem = restoredUploadItemsById.get(uploadId);
    if (!restoredItem || uploadInProgress) return;
    const queueItem = uploadQueueByFile.get(restoredItem.file);
    const percent = Math.max(queueItem?.progress || 0, Number(event.detail?.percent) || 0);
    updatePendingUploadProgress(uploadId, percent);
    setUploadItemState(restoredItem.file, 'uploading', percent);
    restoredStreamingUploadsActive = true;
    syncUploadNavigationLock();
    showProgressModal();
  });

  async function runWithConcurrency(items, concurrency, worker) {
    let nextIndex = 0;
    const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (nextIndex < items.length) {
        await waitForUploadResume();
        const index = nextIndex++;
        await worker(items[index], index);
      }
    });
    await Promise.all(workers);
  }

  async function runFileUploadBatch(items, worker) {
    // Starting hundreds of Files at once creates huge IndexedDB work without
    // exceeding the service worker's global network concurrency anyway.
    await runWithConcurrency(items, FILE_UPLOAD_CONCURRENCY, worker);
  }

  if (uploadInput) {
    uploadInput.addEventListener('change', async (e) => {
      const files = Array.from(e.target.files);
      if (files.length === 0) return;
      if (!canWriteCurrentFolder()) {
        uploadInput.value = '';
        return;
      }

      if (window.primeNotificationSound) window.primeNotificationSound();
      window.harborPwa?.prepareUploadNotifications();
      startUploadSession();
      prepareUploadQueue(files);
      showProgressModal();
      
      try {
        await uploadFlatFiles(files, { deferStats: files.length > 1 });
        uploadInput.value = '';
        await completeVisibleUploadSession();
      } catch (err) {
        await finishFailedUpload(err);
      }
    });
  }

  // Drag and Drop uploads
  const dragOverlay = document.getElementById('drag-overlay');
  if (dragOverlay) {
    let activeDropTarget = null;

    window.addEventListener('dragenter', (e) => {
      const types = Array.from(e.dataTransfer?.types || []);
      if (internalItemDrag || types.includes(DRIVE_ITEMS_MIME) || !types.includes('Files')) {
        return;
      }
      e.preventDefault();
      dragOverlay.classList.add('active');
    });

    dragOverlay.addEventListener('dragover', (e) => {
      e.preventDefault();

      dragOverlay.style.pointerEvents = 'none';
      const element = document.elementFromPoint(e.clientX, e.clientY);
      dragOverlay.style.pointerEvents = '';

      const dropTarget = element ? element.closest('.grid-item[data-type="folder"], .sidebar-folder-drop-target') : null;
      if (dropTarget !== activeDropTarget) {
        if (activeDropTarget) {
          activeDropTarget.classList.remove('is-drop-target');
        }
        activeDropTarget = dropTarget;
        if (activeDropTarget) {
          activeDropTarget.classList.add('is-drop-target');
        }
      }
    });

    dragOverlay.addEventListener('dragleave', (e) => {
      if (e.relatedTarget === null) {
        dragOverlay.classList.remove('active');
        if (activeDropTarget) {
          activeDropTarget.classList.remove('is-drop-target');
          activeDropTarget = null;
        }
      }
    });

    // Helper to read directory entries recursively
    function readAllEntries(dirReader) {
      return new Promise((resolve, reject) => {
        const allEntries = [];
        function read() {
          dirReader.readEntries((entries) => {
            if (entries.length === 0) {
              resolve(allEntries);
            } else {
              allEntries.push(...entries);
              read();
            }
          }, reject);
        }
        read();
      });
    }

    function yieldToBrowser() {
      return new Promise(resolve => setTimeout(resolve, 0));
    }

    function recordSkippedEntry(scanState, entry, err) {
      scanState.skipped = (scanState.skipped || 0) + 1;
      const entryName = entry?.fullPath || entry?.name || 'Unknown entry';
      console.warn(`Skipping dropped item "${entryName}":`, err);
    }

    // Recursive depth-first traversal of FileSystemEntry
    async function traverseEntry(entry, path = '', results = [], scanState = { count: 0, skipped: 0 }) {
      if (uploadCancelled) throw new Error('Upload cancelled');

      if (entry.isFile) {
        let file;
        try {
          file = await new Promise((resolve, reject) => entry.file(resolve, reject));
        } catch (err) {
          recordSkippedEntry(scanState, entry, err);
          return;
        }
        results.push({
          type: 'file',
          file: file,
          path: path
        });
        scanState.count += 1;
      } else if (entry.isDirectory) {
        const currentPath = path ? `${path}/${entry.name}` : entry.name;
        results.push({
          type: 'directory',
          name: entry.name,
          path: currentPath
        });
        scanState.count += 1;
        
        const dirReader = entry.createReader();
        let entries;
        try {
          entries = await readAllEntries(dirReader);
        } catch (err) {
          recordSkippedEntry(scanState, entry, err);
          return;
        }
        for (const childEntry of entries) {
          await traverseEntry(childEntry, currentPath, results, scanState);
        }
      }

      if (scanState.count > 0 && scanState.count % 100 === 0) {
        uploadProgressText.textContent = `Scanning dropped items... ${scanState.count} found`;
        updateProgress(0, `${scanState.count} items found`);
        await yieldToBrowser();
      }
    }

    dragOverlay.addEventListener('drop', async (e) => {
      e.preventDefault();
      dragOverlay.classList.remove('active');
      if (!canWriteCurrentFolder()) return;

      const destinationFolderId = activeDropTarget ? activeDropTarget.dataset.id : undefined;
      if (activeDropTarget) {
        activeDropTarget.classList.remove('is-drop-target');
        activeDropTarget = null;
      }

      if (window.clearSelection) window.clearSelection();
      if (window.primeNotificationSound) window.primeNotificationSound();
      window.harborPwa?.prepareUploadNotifications();
      startUploadSession();

      const items = Array.from(e.dataTransfer.items || []);
      const droppedFiles = Array.from(e.dataTransfer.files || []);
      const droppedEntries = items
        .filter(item => item.kind === 'file')
        .map(item => item.webkitGetAsEntry ? item.webkitGetAsEntry() : null)
        .filter(Boolean);
      const hasDroppedDirectory = droppedEntries.some(entry => entry.isDirectory);

      if (droppedFiles.length > 0 && !hasDroppedDirectory) {
        if (droppedFiles.length === 0) return;

        prepareUploadQueue(droppedFiles);
        showProgressModal();
        try {
          await uploadFlatFiles(droppedFiles, { 
            deferStats: droppedFiles.length > 1, 
            destinationFolderId 
          });
          await completeVisibleUploadSession();
        } catch (err) {
          await finishFailedUpload(err);
        }
        return;
      }

      if (items.length === 0) {
        finishUploadSession();
        return;
      }

      showProgressModal();
      uploadProgressText.textContent = 'Scanning dropped items...';

      const queue = [];
      let skippedScanEntries = 0;
      try {
        const scanState = { count: 0, skipped: 0 };
        for (const entry of droppedEntries) {
          await traverseEntry(entry, '', queue, scanState);
        }
        skippedScanEntries = scanState.skipped || 0;

        if (queue.length === 0 && droppedFiles.length > 0) {
          for (const file of droppedFiles) {
            queue.push({
              type: 'file',
              file,
              path: ''
            });
          }
        }
      } catch (err) {
        await finishFailedUpload(err, `Failed to scan files: ${err.message}`);
        return;
      }

      if (skippedScanEntries > 0) {
        updateProgress(0, `${skippedScanEntries} unreadable item${skippedScanEntries === 1 ? '' : 's'} skipped`, { force: true });
      }

      if (queue.length === 0) {
        if (droppedFiles.length > 0) {
          try {
            prepareUploadQueue(droppedFiles);
            await uploadFlatFiles(droppedFiles, { 
              deferStats: droppedFiles.length > 1,
              destinationFolderId
            });
            await completeVisibleUploadSession();
          } catch (err) {
            await finishFailedUpload(err);
          }
        } else if (uploadProgressModal) {
          finishUploadSession();
          uploadProgressModal.classList.add('hidden');
        }
        return;
      }

      const pathFolderIdMap = {
        '': destinationFolderId !== undefined ? destinationFolderId : (window.getCurrentFolderId ? window.getCurrentFolderId() : '')
      };
      const isLargeQueue = queue.length > 1;
      const directoryItems = queue.filter(item => item.type === 'directory');
      const fileItems = queue.filter(item => item.type === 'file');
      prepareUploadQueue(fileItems.map(item => item.file));

      try {
        for (let i = 0; i < directoryItems.length; i++) {
          if (uploadCancelled) throw new Error('Upload cancelled');

          const item = directoryItems[i];
          const parentPath = getParentPath(item.path);
          const parentFolderId = pathFolderIdMap[parentPath];
          uploadProgressText.textContent = `Creating folders (${i + 1} of ${directoryItems.length})`;

          const folderId = await createFolderOnServer(item.name, parentFolderId, { deferStats: isLargeQueue });
          pathFolderIdMap[item.path] = folderId;
        }

        await runFileUploadBatch(fileItems, async (item) => {
          if (uploadCancelled) throw new Error('Upload cancelled');

          const parentFolderId = pathFolderIdMap[item.path];
          await uploadFileInChunks(item.file, parentFolderId, (percent) => {
            setUploadItemState(item.file, 'uploading', percent);
          }, { deferStats: isLargeQueue });
          setUploadItemState(item.file, 'complete', 100);
        });

        await completeVisibleUploadSession();
      } catch (err) {
        await finishFailedUpload(err, `Drop upload failed: ${err.message}`);
      }
    });
  }

  async function uploadFlatFiles(files, { deferStats = false, destinationFolderId = undefined } = {}) {
    await runFileUploadBatch(files, async (file) => {
      if (uploadCancelled) throw new Error('Upload cancelled');

      await uploadFileInChunks(file, destinationFolderId, (percent) => {
        setUploadItemState(file, 'uploading', percent);
      }, { deferStats });
      setUploadItemState(file, 'complete', 100);
    });
  }

  // Helper to resolve parent path of a relative path
  function getParentPath(path) {
    const idx = path.lastIndexOf('/');
    if (idx === -1) return '';
    return path.substring(0, idx);
  }

  // Helper to create a folder on the server
  async function createFolderOnServer(name, parentId, { deferStats = false } = {}) {
    const res = await fetchWithConnectionRecovery('/api/folders', {
      method: 'POST',
      signal: uploadSessionController?.signal,
      headers: {
        'Content-Type': 'application/json',
        'x-csrf-token': csrfToken
      },
      body: JSON.stringify({ name, parentId, deferStats })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Failed to create directory');
    }
    const data = await res.json();
    return data.folder.id;
  }

  // Sidebar folder upload button
  if (sidebarFolderUploadBtn) {
    sidebarFolderUploadBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!canWriteCurrentFolder()) return;
      if (newDropdownMenu) newDropdownMenu.classList.add('hidden');
      const folderUploadInput = document.getElementById('folder-upload-input');
      if (folderUploadInput) folderUploadInput.click();
    });
  }

  const folderUploadInput = document.getElementById('folder-upload-input');
  if (folderUploadInput) {
    folderUploadInput.addEventListener('change', async (e) => {
      const files = Array.from(e.target.files);
      if (files.length === 0) return;
      if (!canWriteCurrentFolder()) {
        folderUploadInput.value = '';
        return;
      }

      if (window.primeNotificationSound) window.primeNotificationSound();
      window.harborPwa?.prepareUploadNotifications();
      startUploadSession();

      const queue = [];
      const seenDirs = new Set();

      files.forEach(file => {
        const relativePath = file.webkitRelativePath || '';
        const parts = relativePath.split('/');
        let currentPath = '';
        for (let i = 0; i < parts.length - 1; i++) {
          const dirName = parts[i];
          currentPath = currentPath ? `${currentPath}/${dirName}` : dirName;
          if (!seenDirs.has(currentPath)) {
            seenDirs.add(currentPath);
          }
        }
      });

      const sortedDirs = Array.from(seenDirs).sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));

      sortedDirs.forEach(dirPath => {
        const parts = dirPath.split('/');
        const dirName = parts[parts.length - 1];
        queue.push({
          type: 'directory',
          name: dirName,
          path: dirPath
        });
      });

      files.forEach(file => {
        const relativePath = file.webkitRelativePath || '';
        const parts = relativePath.split('/');
        queue.push({
          type: 'file',
          file: file,
          path: parts.slice(0, -1).join('/')
        });
      });

      const pathFolderIdMap = {
        '': window.getCurrentFolderId ? window.getCurrentFolderId() : ''
      };
      const isLargeQueue = queue.length > 1;
      const directoryItems = queue.filter(item => item.type === 'directory');
      const fileItems = queue.filter(item => item.type === 'file');
      prepareUploadQueue(fileItems.map(item => item.file));
      showProgressModal();

      try {
        for (let i = 0; i < directoryItems.length; i++) {
          if (uploadCancelled) throw new Error('Upload cancelled');

          const item = directoryItems[i];
          const parentPath = getParentPath(item.path);
          const parentFolderId = pathFolderIdMap[parentPath];
          uploadProgressText.textContent = `Creating folders (${i + 1} of ${directoryItems.length})`;

          const folderId = await createFolderOnServer(item.name, parentFolderId, { deferStats: isLargeQueue });
          pathFolderIdMap[item.path] = folderId;
        }

        await runFileUploadBatch(fileItems, async (item) => {
          if (uploadCancelled) throw new Error('Upload cancelled');

          const parentFolderId = pathFolderIdMap[item.path];
          await uploadFileInChunks(item.file, parentFolderId, (percent) => {
            setUploadItemState(item.file, 'uploading', percent);
          }, { deferStats: isLargeQueue });
          setUploadItemState(item.file, 'complete', 100);
        });

        folderUploadInput.value = '';
        await completeVisibleUploadSession();
      } catch (err) {
        folderUploadInput.value = '';
        await finishFailedUpload(err, `Folder upload failed: ${err.message}`);
      }
    });
  }

  async function playUploadSuccessSound() {
    updateProgress(100, 'Upload complete', { force: true });
    if (window.playNotificationSound) {
      await window.playNotificationSound();
    }
  }

  async function completeVisibleUploadSession() {
    finishUploadSession();
    uploadProgressModal?.classList.add('hidden');
    showDriveToast('Upload complete', 'success');

    // Check availability immediately; notification audio must not delay it.
    restorePendingUploadStatus().catch(err => {
      console.warn('Could not monitor completed uploads:', err);
    });
    void playUploadSuccessSound();
  }

  function showProgressModal() {
    if (uploadProgressModal) uploadProgressModal.classList.remove('hidden');
    updateProgress(0, 'Preparing file slices...', { force: true, showPercent: false });
  }

  function updateProgress(percent, detailText, { force = false, showPercent = true } = {}) {
    const now = Date.now();
    if (!force && now - lastProgressUpdateAt < 100 && percent < 100) {
      return;
    }
    lastProgressUpdateAt = now;
    if (uploadProgressBar) uploadProgressBar.style.width = `${percent}%`;
    if (uploadProgressDetails) {
      uploadProgressDetails.textContent = showPercent
        ? `${formatUploadPercent(percent)} - ${detailText}`
        : detailText;
    }
  }

  async function uploadFileInChunks(file, folderId, onProgress, { deferStats = false } = {}) {
    const resolvedFolderId = folderId !== undefined ? folderId : (window.getCurrentFolderId ? window.getCurrentFolderId() : '');
    const replaceFileId = await window.resolveUploadConflict(file.name, '/api/upload/conflict', resolvedFolderId, csrfToken, file);
    const { uploadId, chunkSize, isNewUpload } = getOrCreateUploadIdentity(file, resolvedFolderId);
    const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));
    activeUploadIds.add(uploadId);
    let uploadCompleted = false;

    try {
      setUploadItemState(file, 'uploading', 0);

      // Hand the File to the service worker before the page performs any
      // network await. Every selected File is therefore worker-owned almost
      // immediately, including files that would previously have remained in
      // the page-only queue and disappeared after refresh.
      if (window.harborPwa?.streamUpload) {
        const streamed = await window.harborPwa.streamUpload({
          file,
          uploadId,
          filename: file.name,
          folderId: resolvedFolderId,
          fileSize: file.size,
          totalChunks,
          chunkSize,
          isNewUpload,
          csrfToken,
          deferStats,
          replaceFileId
        }, percent => {
          updatePendingUploadProgress(uploadId, percent);
          if (onProgress) onProgress(percent);
          else updateProgress(percent, 'Uploading file');
        });
        if (streamed?.handled) {
          setUploadItemState(file, 'complete', 100);
          window.harborPwa?.trackUpload({ uploadId, filename: file.name });
          uploadCompleted = true;
          return { processing: true };
        }
      }

      // A new random upload id cannot have server chunks. Skip the resume
      // lookup so the first upload request begins immediately.
      let statusData = { completed: false, processing: false, uploadedChunks: [] };
      if (!isNewUpload) {
        const statusRes = await fetchWithConnectionRecovery(`/api/upload/status?uploadId=${encodeURIComponent(uploadId)}`, {
          signal: uploadSessionController?.signal
        });
        if (!statusRes.ok) throw new Error(`Upload status check failed with status ${statusRes.status}`);
        statusData = await statusRes.json();
      }
      if (statusData.completed) {
        uploadCompleted = true;
        clearUploadIdentity(file);
        markUploadAvailable();
        return { completed: true };
      }
      if (statusData.processing) {
        setUploadItemState(file, 'complete', 100);
        window.harborPwa?.trackUpload({ uploadId, filename: file.name });
        uploadCompleted = true;
        return { processing: true };
      }
      const uploadedChunks = new Set(statusData.uploadedChunks || []);

      // 2. Upload missing chunks with bounded concurrency.
      const missingChunkIndices = [];
      for (let i = 0; i < totalChunks; i++) {
        if (!uploadedChunks.has(i)) missingChunkIndices.push(i);
      }

      let completedChunks = uploadedChunks.size;
      if (completedChunks > 0 && onProgress) {
        onProgress(roundUploadPercent((completedChunks / totalChunks) * 98));
      }

      const uploadMissingChunk = async (i) => {
        await waitForUploadResume();
        if (uploadCancelled) throw new Error('Upload cancelled');
        const start = i * chunkSize;
        const end = Math.min(file.size, start + chunkSize);
        const chunkBlob = file.slice(start, end);

        const formData = new FormData();
        formData.append('uploadId', uploadId);
        formData.append('chunkIndex', i);
        formData.append('chunkOffset', start);
        formData.append('fileSize', file.size);
        formData.append('chunk', chunkBlob, `chunk_${i}`);

        await uploadChunkWithRetry(formData);

        completedChunks += 1;
        const percent = Math.min(98, roundUploadPercent((completedChunks / totalChunks) * 98));
        if (onProgress) onProgress(percent);
        else updateProgress(percent, `Uploaded chunk ${i + 1} of ${totalChunks}`);
      };

      // Complete one small block first so genuine progress appears quickly;
      // then use parallel requests for the remainder of the file.
      if (completedChunks === 0 && missingChunkIndices.length > 0) {
        await uploadMissingChunk(missingChunkIndices.shift());
      }
      await runWithConcurrency(missingChunkIndices, CHUNK_UPLOAD_CONCURRENCY, uploadMissingChunk);

      // 3. Request final merge
      setUploadItemState(file, 'uploading', 99);
      if (!onProgress) updateProgress(99, 'Saving upload...', { force: true });
      
      const completeRes = await fetchWithConnectionRecovery('/api/upload/complete', {
        method: 'POST',
        signal: uploadSessionController?.signal,
        headers: {
          'Content-Type': 'application/json',
          'x-csrf-token': csrfToken
        },
        body: JSON.stringify({
          uploadId,
          totalChunks,
          filename: file.name,
          fileSize: file.size,
          folderId: resolvedFolderId,
          deferStats,
          replaceFileId
        })
      });

      if (!completeRes.ok) {
        const errData = await completeRes.json().catch(() => ({}));
        throw new Error(errData.error || 'Merge request failed on the server');
      }
      window.harborPwa?.trackUpload({ uploadId, filename: file.name });
      uploadCompleted = true;
      return { processing: true };

    } catch (err) {
      if (!uploadCancelled && err.name !== 'AbortError') {
        setUploadItemState(file, 'failed', 0);
        console.error(err);
        alert(`Upload stopped for ${file.name}: ${err.message}. Uploaded chunks were kept; select the same file again to resume.`);
        err.uploadAlertShown = true;
      }
      throw err;
    } finally {
      if (uploadCompleted) {
        activeUploadIds.delete(uploadId);
      }
    }
  }

  async function uploadChunkWithRetry(formData, attempt = 1) {
    try {
      await waitForUploadResume();
      const res = await fetchWithConnectionRecovery('/api/upload/chunk', {
        method: 'POST',
        signal: uploadSessionController?.signal,
        headers: {
          'x-csrf-token': csrfToken
        },
        body: formData
      });

      if (res.status === 429) {
        const retryAfterSeconds = parseInt(res.headers.get('Retry-After') || '', 10);
        const retryDelay = Number.isFinite(retryAfterSeconds)
          ? retryAfterSeconds * 1000
          : 5000 * attempt;
        throw Object.assign(new Error('Upload is being rate limited'), {
          isRateLimited: true,
          retryDelay
        });
      }

      if (!res.ok) throw new Error(`Status ${res.status}`);
    } catch (err) {
      if (err.name === 'AbortError' || uploadCancelled) throw err;

      if (attempt < 5) {
        const retryDelay = err.isRateLimited ? err.retryDelay : 1000 * attempt;
        console.warn(`Chunk upload retry attempt ${attempt}...`);
        await new Promise(r => setTimeout(r, retryDelay));
        return uploadChunkWithRetry(formData, attempt + 1);
      }
      throw err;
    }
  }

  // Simple MD5/Hash helper for uniqueness
  function md5(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = (hash << 5) - hash + char;
      hash = hash & hash; // Convert to 32bit integer
    }
    return Math.abs(hash).toString(16);
  }

  restorePendingUploadStatus().catch(err => {
    console.warn('Pending upload status could not be restored:', err);
  });

  // Expose triggers globally
  window.clearSelection = clearSelection;
  window.selectedItems = () => selectedItems;
  window.selectAllDriveItems = selectAllItems;
  window.setSelectedDriveItems = setSelectedItems;
  window.getDriveSelectionPayload = getClipboardItemsFromSelection;
  window.formatBytes = formatBytes;
});
