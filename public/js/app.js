(function () {
  var maxMb = 100;
  var MAX_BYTES = maxMb * 1024 * 1024;
  var ALLOWED_EXTS = ['.mp4', '.mov'];
  var ALLOWED_MIMES = ['video/mp4', 'video/quicktime', 'application/mp4', ''];

  var uploadView = document.getElementById('upload-view');
  var resultView = document.getElementById('result-view');
  var dropzone = document.getElementById('dropzone');
  var fileInput = document.getElementById('file-input');
  var selectFileBtn = document.getElementById('select-file-btn');

  var progressPanel = document.getElementById('progress-panel');
  var progressFilename = document.getElementById('progress-filename');
  var progressPercent = document.getElementById('progress-percent');
  var progressBar = document.getElementById('progress-bar');
  var progressBytes = document.getElementById('progress-bytes');
  var cancelUploadBtn = document.getElementById('cancel-upload-btn');

  var errorBox = document.getElementById('error-box');
  var errorText = document.getElementById('error-text');

  var resultMeta = document.getElementById('result-meta');
  var shareUrlInput = document.getElementById('share-url-input');
  var embedCodeInput = document.getElementById('embed-code-input');
  var deleteUrlInput = document.getElementById('delete-url-input');
  var deleteTokenText = document.getElementById('delete-token-text');
  var openPlayerLink = document.getElementById('open-player-link');
  var uploadAnotherBtn = document.getElementById('upload-another-btn');

  var currentXhr = null;

  fetch('/api/health')
    .then(function (res) {
      return res.ok ? res.json() : null;
    })
    .then(function (info) {
      if (info && Number.isFinite(info.maxFileSizeMb) && info.maxFileSizeMb > 0) {
        maxMb = info.maxFileSizeMb;
        MAX_BYTES = maxMb * 1024 * 1024;
      }
    })
    .catch(function () {});

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function showError(message) {
    errorText.textContent = message;
    errorBox.classList.remove('is-hidden');
  }

  function hideError() {
    errorText.textContent = '';
    errorBox.classList.add('is-hidden');
  }

  function setUploadingState(isUploading) {
    dropzone.classList.toggle('is-disabled', isUploading);
    selectFileBtn.disabled = isUploading;
    progressPanel.classList.toggle('is-hidden', !isUploading);
  }

  function validateClientFile(file) {
    if (!file) {
      return 'Tidak ada file yang dipilih.';
    }
    var name = (file.name || '').toLowerCase();
    var hasValidExt = ALLOWED_EXTS.some(function (ext) {
      return name.endsWith(ext);
    });
    var mime = (file.type || '').toLowerCase().split(';')[0].trim();

    if (!hasValidExt || ALLOWED_MIMES.indexOf(mime) === -1) {
      return 'Format file tidak didukung. Hanya file video MP4 (.mp4) dan MOV (.mov) yang diizinkan.';
    }

    if (file.size <= 0) {
      return 'File video kosong atau rusak.';
    }

    if (file.size > MAX_BYTES) {
      return 'Ukuran file (' + formatBytes(file.size) + ') melebihi batas maksimal ' + maxMb + ' MB.';
    }

    return null;
  }

  function uploadFile(file) {
    hideError();

    var validationError = validateClientFile(file);
    if (validationError) {
      showError(validationError);
      fileInput.value = '';
      return;
    }

    setUploadingState(true);
    progressFilename.textContent = file.name;
    progressPercent.textContent = '0%';
    progressBar.style.width = '0%';
    progressBytes.textContent = '0 MB / ' + formatBytes(file.size);

    var formData = new FormData();
    formData.append('video', file);

    var xhr = new XMLHttpRequest();
    currentXhr = xhr;
    xhr.open('POST', '/api/upload', true);

    xhr.upload.onprogress = function (event) {
      if (!event.lengthComputable) return;
      var percent = Math.min(100, Math.round((event.loaded / event.total) * 100));
      progressPercent.textContent = percent + '%';
      progressBar.style.width = percent + '%';
      progressBytes.textContent = formatBytes(event.loaded) + ' / ' + formatBytes(event.total);
    };

    xhr.onload = function () {
      currentXhr = null;
      setUploadingState(false);
      fileInput.value = '';

      var payload = null;
      try {
        payload = JSON.parse(xhr.responseText);
      } catch (_) {
        payload = null;
      }

      if (xhr.status >= 200 && xhr.status < 300 && payload && payload.id) {
        renderResult(payload);
        return;
      }

      var errMsg =
        (payload && payload.error) ||
        (xhr.status === 413
          ? 'Ukuran file melebihi batas maksimal 100 MB.'
          : 'Gagal mengunggah video. Pastikan format MP4/MOV valid.');
      showError(errMsg);
    };

    xhr.onerror = function () {
      currentXhr = null;
      setUploadingState(false);
      fileInput.value = '';
      showError('Koneksi terputus saat mengunggah video. Silakan coba lagi.');
    };

    xhr.onabort = function () {
      currentXhr = null;
      setUploadingState(false);
      fileInput.value = '';
      showError('Unggahan dibatalkan.');
    };

    xhr.send(formData);
  }

  function renderResult(data) {
    uploadView.classList.add('is-hidden');
    resultView.classList.remove('is-hidden');

    var extLabel = data.mimeType === 'video/quicktime' ? 'MOV' : 'MP4';
    resultMeta.textContent = extLabel + ' · ' + formatBytes(data.sizeBytes);
    shareUrlInput.value = data.shareUrl;
    embedCodeInput.value = data.embedCode;
    deleteUrlInput.value = data.deleteUrl;
    deleteTokenText.textContent = data.deleteToken;
    openPlayerLink.href = '/v/' + encodeURIComponent(data.id);
  }

  function resetToUpload() {
    hideError();
    resultView.classList.add('is-hidden');
    uploadView.classList.remove('is-hidden');
    fileInput.value = '';
  }

  function copyFromTarget(targetId, btnEl) {
    var target = document.getElementById(targetId);
    if (!target) return;

    var value = target.value || '';
    var originalText = btnEl.textContent;

    function markCopied() {
      btnEl.textContent = 'Tersalin';
      setTimeout(function () {
        btnEl.textContent = originalText;
      }, 1500);
    }

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(value).then(markCopied).catch(function () {
        target.select();
        try {
          document.execCommand('copy');
          markCopied();
        } catch (_) {}
      });
    } else {
      target.select();
      try {
        document.execCommand('copy');
        markCopied();
      } catch (_) {}
    }
  }

  selectFileBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    fileInput.click();
  });

  dropzone.addEventListener('click', function () {
    fileInput.click();
  });

  dropzone.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });

  dropzone.addEventListener('dragover', function (e) {
    e.preventDefault();
    dropzone.classList.add('is-dragover');
  });

  dropzone.addEventListener('dragleave', function () {
    dropzone.classList.remove('is-dragover');
  });

  dropzone.addEventListener('drop', function (e) {
    e.preventDefault();
    dropzone.classList.remove('is-dragover');
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      uploadFile(e.dataTransfer.files[0]);
    }
  });

  fileInput.addEventListener('change', function () {
    if (fileInput.files && fileInput.files.length > 0) {
      uploadFile(fileInput.files[0]);
    }
  });

  cancelUploadBtn.addEventListener('click', function () {
    if (currentXhr) {
      currentXhr.abort();
    }
  });

  uploadAnotherBtn.addEventListener('click', resetToUpload);

  var copyButtons = document.querySelectorAll('.copy-btn');
  copyButtons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      var targetId = btn.getAttribute('data-copy-target');
      if (targetId) {
        copyFromTarget(targetId, btn);
      }
    });
  });
})();
