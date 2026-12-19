// Камера телефона
export class Camera {
  constructor(video) {
    this.video = video;
    this.stream = null;
    this.facing = null;
  }

  async open(facing = 'environment') {
    if (!window.isSecureContext) throw Object.assign(new Error('insecure'), { code: 'insecure' });
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw Object.assign(new Error('unsupported'), { code: 'unsupported' });
    if (this.stream && this.facing === facing) return;
    this.close();
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      });
    } catch (e) {
      const code = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? 'denied' : e && e.name === 'NotFoundError' ? 'nocamera' : 'failed';
      throw Object.assign(new Error(code), { code });
    }
    this.facing = facing;
    this.video.srcObject = this.stream;
    this.video.setAttribute('playsinline', '');
    this.video.muted = true;
    await this.video.play().catch(() => {});
    if (!this.video.videoWidth) await new Promise((r) => this.video.addEventListener('loadedmetadata', r, { once: true }));
    this.video.classList.toggle('mirror', facing === 'user');
  }

  close() {
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.facing = null;
  }

  get ready() { return !!this.stream && this.video.videoWidth > 0; }
}

export function cameraErrorText(code) {
  switch (code) {
    case 'insecure': return 'Камера работает только по https-ссылке. Откройте игру по защищённой ссылке.';
    case 'unsupported': return 'Этот браузер не даёт доступ к камере. На iPhone откройте в Safari, на Android — в Chrome.';
    case 'denied': return 'Доступ к камере запрещён. Разрешите камеру для этого сайта в настройках браузера и обновите страницу.';
    case 'nocamera': return 'Камера не найдена.';
    default: return 'Не удалось включить камеру. Закройте другие приложения с камерой и попробуйте снова.';
  }
}
