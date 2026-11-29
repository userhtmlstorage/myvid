(function () {
  var loadingState = document.getElementById('loading-state');
  var errorState = document.getElementById('error-state');
  var playerErrorMsg = document.getElementById('player-error-msg');
  var playerCard = document.getElementById('player-card');
  var videoPlayer = document.getElementById('video-player');
  var videoTitle = document.getElementById('video-title');
  var videoMeta = document.getElementById('video-meta');
  var copyShareBtn = document.getElementById('copy-share-btn');

  var parts = window.location.pathname.split('/').filter(Boolean);
  var videoId = parts[parts.length - 1] || '';

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function formatDate(timestamp) {
    try {
      return new Intl.DateTimeFormat('id-ID', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }).format(new Date(timestamp));
    } catch (_) {
      return '';
    }
  }

  function showError(msg) {
    loadingState.classList.add('is-hidden');
    playerCard.classList.add('is-hidden');
    playerErrorMsg.textContent = msg;
    errorState.classList.remove('is-hidden');
  }

  if (!videoId) {
    showError('ID video tidak ditemukan pada tautan ini.');
    return;
  }

  fetch('/api/videos/' + encodeURIComponent(videoId))
    .then(function (res) {
      return res.json().then(function (data) {
        return { ok: res.ok, data: data };
      });
    })
    .then(function (result) {
      if (!result.ok) {
        showError((result.data && result.data.error) || 'Video tidak ditemukan atau telah dihapus.');
        return;
      }

      var video = result.data;
      document.title = video.originalName + ' — MyVid';
      videoTitle.textContent = video.originalName;

      var extLabel = video.mimeType === 'video/quicktime' ? 'MOV' : 'MP4';
      var metaParts = [
        extLabel,
        formatBytes(video.sizeBytes),
        video.views + ' kali ditonton',
      ];
      var dateLabel = formatDate(video.createdAt);
      if (dateLabel) metaParts.push(dateLabel);

      videoMeta.textContent = metaParts.join(' · ');
      videoPlayer.src = video.streamUrl;

      loadingState.classList.add('is-hidden');
      playerCard.classList.remove('is-hidden');

      copyShareBtn.addEventListener('click', function () {
        var shareUrl = video.shareUrl || window.location.href;
        var originalText = copyShareBtn.textContent;

        function markCopied() {
          copyShareBtn.textContent = 'Link Tersalin';
          setTimeout(function () {
            copyShareBtn.textContent = originalText;
          }, 1500);
        }

        function fallbackCopy() {
          var tmp = document.createElement('textarea');
          tmp.value = shareUrl;
          tmp.setAttribute('readonly', '');
          tmp.style.position = 'fixed';
          tmp.style.opacity = '0';
          document.body.appendChild(tmp);
          tmp.select();
          try {
            document.execCommand('copy');
            markCopied();
          } catch (_) {}
          document.body.removeChild(tmp);
        }

        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(shareUrl).then(markCopied).catch(fallbackCopy);
        } else {
          fallbackCopy();
        }
      });
    })
    .catch(function () {
      showError('Gagal memuat informasi video dari server.');
    });

  videoPlayer.addEventListener('error', function () {
    showError('Video tidak dapat diputar karena berkas rusak atau format codec tidak didukung browser.');
  });
})();
