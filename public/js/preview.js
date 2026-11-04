// Client-side file preview initializations
document.addEventListener('DOMContentLoaded', async () => {
  const previewDataEl = document.getElementById('preview-metadata');
  if (!previewDataEl) return;

  const fileId = previewDataEl.dataset.fileId;
  const fileType = previewDataEl.dataset.type;
  const fileName = previewDataEl.dataset.name;
  const streamUrl = previewDataEl.dataset.streamUrl || `/preview/stream/${fileId}`;

  if (fileType === 'video') {
    const video = document.getElementById('video-player');
    const button = document.getElementById('video-compatible-btn');
    const status = document.getElementById('video-preview-status');
    let converting = false;
    let compatible = false;
    let stopped = false;
    let timer;
    const controller = new AbortController();
    window.addEventListener('pagehide', () => {
      stopped = true;
      clearTimeout(timer);
      controller.abort();
    }, { once: true });
    async function useCompatible() {
      if (!video || converting || compatible || stopped) return;
      converting = true;
      button.disabled = true;
      const time = video.currentTime || 0;
      video.pause();
      status.textContent = 'Preparing a compatible video preview. Large videos may take a few minutes…';
      const endpoint = new URL(streamUrl, window.location.origin);
      endpoint.pathname = `/preview/media/${encodeURIComponent(fileId)}`;
      endpoint.searchParams.delete('compatible');
      const poll = async () => {
        if (stopped) return;
        try {
          const response = await fetch(endpoint, { signal: controller.signal });
          const result = await response.json();
          if (!response.ok || result.state === 'failed') throw new Error('Preview unavailable');
          if (result.state === 'processing') {
            if (result.phase === 'queued') {
              status.textContent = 'Waiting for another video preview to finish…';
            } else {
              const progress = Number.isFinite(result.progress) ? ` ${result.progress}% complete.` : '';
              const seconds = Number.isFinite(result.elapsedSeconds) ? result.elapsedSeconds : 0;
              const elapsed = seconds >= 60 ? ` Running for ${Math.floor(seconds / 60)}m ${seconds % 60}s.` : '';
              status.textContent = `Converting video preview.${progress}${elapsed} You can leave this page and return later.`;
            }
            timer = setTimeout(poll, 2000);
            return;
          }
          if (result.state !== 'ready' || !result.url) throw new Error('Invalid preview response');
          compatible = true;
          video.addEventListener('loadedmetadata', () => {
            if (time && Number.isFinite(video.duration)) video.currentTime = Math.min(time, video.duration);
            video.play().catch(() => {});
          }, { once: true });
          video.src = result.url;
          video.load();
          button.hidden = true;
          status.textContent = 'Playing compatible preview.';
        } catch {
          if (stopped) return;
          status.textContent = 'Could not prepare this video preview. Download the original to watch it, or try again.';
          button.disabled = false;
          converting = false;
        }
      };
      await poll();
    }
    button?.addEventListener('click', useCompatible);
    video?.addEventListener('error', () => {
      if (compatible) status.textContent = 'This browser could not play the preview. Download the original to watch it.';
      else useCompatible();
    });
    // Some browsers accept the audio track without reporting a video decode error.
    const checkPicture = () => { if (video.readyState >= 2 && !video.videoWidth) useCompatible(); };
    video?.addEventListener('loadeddata', checkPicture);
    video?.addEventListener('playing', checkPicture);
    if (video?.error) useCompatible();
    else if (video) checkPicture();
  }

  // 1. IMAGE PREVIEW (LightGallery)
  if (fileType === 'image') {
    const lgEl = document.getElementById('lightgallery-container');
    if (lgEl && typeof lightGallery !== 'undefined') {
      lightGallery(lgEl, {
        selector: '.lg-item',
        download: true,
        zoom: true,
        alignHtml: 'center',
        mobileSettings: { controls: true, showCloseIcon: true }
      });
      // Click immediately to open viewer
      document.querySelector('.lg-item')?.click();
    }
  }

  // 2. EXCEL PREVIEW
  if (fileType === 'excel') {
    const container = document.getElementById('excel-container');
    if (container) {
      container.innerHTML = '<div class="text-center py-8 text-gray-400">Loading spreadsheet data...</div>';
      try {
        const response = await fetch(streamUrl);
        const arrayBuffer = await response.arrayBuffer();

        // Use global ExcelViewer from SuperYesifang
        if (typeof ExcelViewer !== 'undefined') {
          new ExcelViewer(container, arrayBuffer);
        } else if (typeof XLSX !== 'undefined') {
          // Fallback to SheetJS XLSX rendering
          const data = new Uint8Array(arrayBuffer);
          const workbook = XLSX.read(data, { type: 'array' });
          
          let html = '<div class="flex space-x-4 border-b border-gray-700 pb-2 mb-4 overflow-x-auto">';
          workbook.SheetNames.forEach((sheetName, index) => {
            html += `<button class="sheet-tab px-4 py-2 text-sm font-semibold rounded-lg ${index === 0 ? 'bg-teal-600 text-white' : 'text-gray-400 hover:text-white'}" data-index="${index}">${sheetName}</button>`;
          });
          html += '</div>';

          workbook.SheetNames.forEach((sheetName, index) => {
            const worksheet = workbook.Sheets[sheetName];
            const sheetHtml = XLSX.utils.sheet_to_html(worksheet, { header: '', footer: '' });
            html += `<div class="sheet-content overflow-auto ${index === 0 ? '' : 'hidden'}" id="sheet-${index}">${sheetHtml}</div>`;
          });

          container.innerHTML = html;

          // Wire sheet tab switching
          const tabs = container.querySelectorAll('.sheet-tab');
          tabs.forEach(tab => {
            tab.addEventListener('click', () => {
              tabs.forEach(t => t.className = 'sheet-tab px-4 py-2 text-sm font-semibold rounded-lg text-gray-400 hover:text-white');
              tab.className = 'sheet-tab px-4 py-2 text-sm font-semibold rounded-lg bg-teal-600 text-white';
              
              const idx = tab.dataset.index;
              container.querySelectorAll('.sheet-content').forEach(c => c.classList.add('hidden'));
              container.querySelector(`#sheet-${idx}`).classList.remove('hidden');
            });
          });
        }
      } catch (err) {
        container.innerHTML = `<div class="text-red-500 py-8">Failed to render spreadsheet: ${err.message}</div>`;
      }
    }
  }

  // 3. MARKDOWN PREVIEW (Marked)
  if (fileType === 'markdown') {
    const rawEl = document.getElementById('markdown-raw');
    const contentEl = document.getElementById('markdown-content');
    if (rawEl && contentEl && typeof marked !== 'undefined') {
      const rawText = rawEl.value;
      contentEl.innerHTML = marked.parse(rawText);
    }
  }

  // 4. CODE PREVIEW (js-beautify)
  if (fileType === 'code') {
    const rawEl = document.getElementById('code-raw');
    const contentEl = document.getElementById('code-content');
    if (rawEl && contentEl) {
      const rawCode = rawEl.value;
      let formatted = rawCode;
      
      const ext = fileName.split('.').pop().toLowerCase();
      
      // Run formatter based on extension
      if (typeof js_beautify !== 'undefined') {
        const opts = { indent_size: 2, space_in_empty_paren: true };
        if (['js', 'ts', 'json'].includes(ext)) {
          formatted = js_beautify(rawCode, opts);
        } else if (['html', 'xml'].includes(ext)) {
          formatted = html_beautify(rawCode, opts);
        } else if (['css'].includes(ext)) {
          formatted = css_beautify(rawCode, opts);
        }
      }

      // Add line numbers manually for a clean pretty read-only layout
      const lines = formatted.split('\n');
      let lineNumberedHtml = '<table class="w-full text-left font-mono text-sm text-gray-800">';
      lines.forEach((line, index) => {
        const escaped = escapeHtml(line);
        lineNumberedHtml += `
          <tr class="hover:bg-gray-100">
            <td class="text-gray-400 pr-4 border-r border-gray-200 text-right select-none w-10 align-top">${index + 1}</td>
            <td class="pl-4 whitespace-pre font-mono text-gray-800">${escaped || ' '}</td>
          </tr>
        `;
      });
      lineNumberedHtml += '</table>';
      
      contentEl.innerHTML = lineNumberedHtml;
    }
  }

  // 5. PRESENTATION PREVIEW (PPTX)
  if (fileType === 'presentation') {
    const container = document.getElementById('pptx-container');
    const controls = document.getElementById('pptx-controls');
    if (container && typeof pptxPreview !== 'undefined') {
      container.innerHTML = '<div class="text-center py-8 text-gray-400"><i class="bi bi-arrow-repeat animate-spin text-2xl mr-2"></i>Loading presentation data...</div>';
      try {
        const response = await fetch(streamUrl);
        const arrayBuffer = await response.arrayBuffer();

        container.innerHTML = '';
        const previewer = pptxPreview.init(container, {
          mode: 'slide',
          width: 800,
          height: 600
        });

        await previewer.preview(arrayBuffer);

        // Update controls
        if (controls) {
          controls.classList.remove('hidden');
          const pageNumEl = document.getElementById('pptx-page-num');
          const updatePageNum = () => {
            if (pageNumEl) {
              pageNumEl.textContent = `Slide ${previewer.currentIndex + 1} / ${previewer.slideCount}`;
            }
          };
          updatePageNum();

          document.getElementById('pptx-prev-btn')?.addEventListener('click', () => {
            previewer.renderPreSlide();
            updatePageNum();
          });

          document.getElementById('pptx-next-btn')?.addEventListener('click', () => {
            previewer.renderNextSlide();
            updatePageNum();
          });

          document.getElementById('pptx-fullscreen-btn')?.addEventListener('click', () => {
            const wrapper = document.getElementById('pptx-container-wrapper');
            if (wrapper) {
              if (wrapper.requestFullscreen) {
                wrapper.requestFullscreen();
              } else if (wrapper.webkitRequestFullscreen) {
                wrapper.webkitRequestFullscreen();
              } else if (wrapper.msRequestFullscreen) {
                wrapper.msRequestFullscreen();
              }
            }
          });
        }
      } catch (err) {
        container.innerHTML = `<div class="text-red-500 py-8">Failed to render presentation: ${err.message}</div>`;
      }
    }
  }

  function escapeHtml(text) {
    return text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }
});
