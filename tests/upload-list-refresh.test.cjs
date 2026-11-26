const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '../public/js/drive.js'), 'utf8');
function section(start, end) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first);
  return source.slice(first, last);
}

function harness(statuses = {}) {
  const timers = new Map();
  const listeners = new Map();
  const pending = Object.fromEntries(Object.keys(statuses).map(uploadId => [uploadId, {
    uploadId, name: `${uploadId}.txt`, size: 20, chunkSize: 10, updatedAt: Date.now()
  }]));
  let timerId = 0;
  let reloads = 0;
  const noOp = () => {};
  const context = vm.createContext({
    console: { ...console, warn: (...args) => { throw new Error(args.join(' ')); } }, Map, Set, Date,
    window: {
      location: { reload: () => { reloads++; } },
      addEventListener: (type, callback) => listeners.set(type, callback)
    },
    document: { querySelectorAll: () => [] },
    setTimeout: (callback, delay) => {
      timers.set(++timerId, { callback, delay });
      return timerId;
    },
    getPendingUploads: () => pending,
    removePendingUploadFingerprint: key => delete pending[key],
    removePendingUploadIds: ids => ids.forEach(id => delete pending[id]),
    fetchRestoredUploadStatus: async id => statuses[id],
    prepareUploadQueue: noOp, setUploadItemState: noOp, updateUploadSummary: noOp,
    roundUploadPercent: Math.round, updatePendingUploadProgress: noOp,
    getAggregateUploadPercent: () => 100, updateProgress: noOp,
    uploadProgressPauseBtn: null, uploadProgressCloseBtn: null,
    uploadProgressModal: null, uploadQueueList: null,
    uploadProgressText: {}, LEGACY_CHUNK_SIZE: 10
  });
  vm.runInContext(`
    let uploadInProgress = false;
    let uploadQueue = [];
    const uploadQueueByFile = new Map();
    const restoredUploadItemsById = new Map();
    let restoredUploadPollGeneration = 0;
    let restoredUploadPollTimer = null;
    let restoredStreamingUploadsActive = false;
    let uploadNavigationLocked = false;
    ${section('  let uploadListingDirty =', '  function explainBlockedNavigation()')}
    ${section('  async function restorePendingUploadStatus()', "  window.addEventListener('harbor:upload-progress'")}
  `, context);
  return {
    pending, timers, listeners, context,
    reloads: () => reloads,
    run: code => vm.runInContext(code, context),
    async tick(delay) {
      for (const [id, timer] of [...timers]) {
        if (timer.delay !== delay) continue;
        timers.delete(id);
        await timer.callback();
      }
    }
  };
}

test('completed files refresh even when another upload is paused or failed', async () => {
  for (const other of [{ uploadedChunks: [0] }, { failed: true }, { processing: true }]) {
    const h = harness({ ready: { completed: true }, other });
    await h.run('restorePendingUploadStatus()');
    await h.tick(250);
    assert.equal(h.reloads(), 1);
    assert.equal(h.pending.ready, undefined);
    assert.ok(h.pending.other, 'Unfinished upload remains recoverable after refresh');
  }
});

test('worker completion refreshes without local resume records and is debounced', async () => {
  const h = harness();
  const completed = h.listeners.get('harbor:upload-synced');
  completed({ detail: { uploadId: 'ready' } });
  completed({ detail: { uploadId: 'another' } });
  await h.tick(250);
  assert.equal(h.reloads(), 1);
});

test('worker completion clears resume metadata to prevent a second refresh on page load', async () => {
  const h = harness({ ready: { completed: true } });
  h.listeners.get('harbor:upload-synced')({ detail: { uploadId: 'ready' } });
  assert.equal(h.pending.ready, undefined);
  await h.tick(250);
  assert.equal(h.reloads(), 1);
});

test('completion never interrupts active transfers and refreshes after they finish', async () => {
  const h = harness();
  h.run('uploadInProgress = true');
  h.run('markUploadAvailable()');
  await h.tick(250);
  assert.equal(h.reloads(), 0);
  h.run('uploadInProgress = false; restoredStreamingUploadsActive = true; syncUploadNavigationLock()');
  await h.tick(250);
  assert.equal(h.reloads(), 0);
  h.run('restoredStreamingUploadsActive = false; syncUploadNavigationLock()');
  await h.tick(250);
  assert.equal(h.reloads(), 1);
});

test('a transfer started during the refresh debounce also blocks navigation', async () => {
  const h = harness();
  h.run('markUploadAvailable(); uploadInProgress = true');
  await h.tick(250);
  assert.equal(h.reloads(), 0);
});

test('processing uploads are checked again after one second before refreshing', async () => {
  const statuses = { ready: { processing: true } };
  const h = harness(statuses);
  await h.run('restorePendingUploadStatus()');
  await h.tick(250);
  assert.equal(h.reloads(), 0);
  assert.ok([...h.timers.values()].some(timer => timer.delay === 1000));
  statuses.ready = { completed: true };
  await h.tick(1000);
  await h.tick(250);
  assert.equal(h.reloads(), 1);
});

test('notification audio cannot delay completion monitoring or leave the upload session active', async () => {
  const calls = [];
  const context = vm.createContext({
    finishUploadSession: () => calls.push('finished'),
    uploadProgressModal: null,
    showDriveToast: () => {},
    restorePendingUploadStatus: async () => calls.push('monitoring'),
    playUploadSuccessSound: () => new Promise(() => {}),
    console
  });
  vm.runInContext(section('  async function completeVisibleUploadSession()', '  function showProgressModal()'), context);
  await vm.runInContext('completeVisibleUploadSession()', context);
  assert.deepEqual(calls, ['finished', 'monitoring']);
});
