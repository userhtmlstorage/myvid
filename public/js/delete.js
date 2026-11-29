(function () {
  var formView = document.getElementById('delete-form-view');
  var successView = document.getElementById('delete-success-view');
  var infoEl = document.getElementById('delete-video-info');
  var form = document.getElementById('delete-form');
  var tokenInput = document.getElementById('token-input');
  var errorBox = document.getElementById('delete-error-box');
  var errorText = document.getElementById('delete-error-text');
  var confirmBtn = document.getElementById('confirm-delete-btn');
  var cancelLink = document.getElementById('cancel-delete-link');

  var parts = window.location.pathname.split('/').filter(Boolean);
  var videoId = parts[parts.length - 1] || '';
  var params = new URLSearchParams(window.location.search);
  var urlToken = params.get('token') || '';

  if (urlToken) {
    tokenInput.value = urlToken;
  }

  function showError(msg) {
    errorText.textContent = msg;
    errorBox.classList.remove('is-hidden');
  }

  function hideError() {
    errorText.textContent = '';
    errorBox.classList.add('is-hidden');
  }

  if (!videoId) {
    infoEl.textContent = 'ID video tidak valid.';
    confirmBtn.disabled = true;
    return;
  }

  cancelLink.href = '/v/' + encodeURIComponent(videoId);

  fetch('/api/videos/' + encodeURIComponent(videoId) + '?count=0')
    .then(function (res) {
      return res.json().then(function (data) {
        return { ok: res.ok, data: data };
      });
    })
    .then(function (result) {
      if (!result.ok) {
        infoEl.textContent = (result.data && result.data.error) || 'Video tidak ditemukan atau sudah dihapus.';
        confirmBtn.disabled = true;
        return;
      }
      infoEl.textContent = 'Anda akan menghapus video "' + result.data.originalName + '" secara permanen.';
    })
    .catch(function () {
      infoEl.textContent = 'Tidak dapat memeriksa status video.';
    });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    hideError();

    var token = (tokenInput.value || '').trim();
    if (!token) {
      showError('Token penghapusan wajib diisi.');
      return;
    }

    confirmBtn.disabled = true;
    confirmBtn.textContent = 'Menghapus...';

    fetch('/api/videos/' + encodeURIComponent(videoId), {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token,
      },
      body: JSON.stringify({ token: token }),
    })
      .then(function (res) {
        return res.json().then(function (data) {
          return { ok: res.ok, data: data };
        });
      })
      .then(function (result) {
        if (!result.ok) {
          confirmBtn.disabled = false;
          confirmBtn.textContent = 'Hapus Video Permanen';
          showError((result.data && result.data.error) || 'Gagal menghapus video.');
          return;
        }

        formView.classList.add('is-hidden');
        successView.classList.remove('is-hidden');
      })
      .catch(function () {
        confirmBtn.disabled = false;
        confirmBtn.textContent = 'Hapus Video Permanen';
        showError('Terjadi kesalahan jaringan saat menghapus video.');
      });
  });
})();
