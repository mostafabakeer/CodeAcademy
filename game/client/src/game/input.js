// إدخال: كيبورد + ماوس + جويستيك لمس
export class Input {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.keys = new Set();
    this.pointer = { x: 0, y: 0, down: false, has: false, lastMove: 0 };
    this.stick = { x: 0, y: 0, active: false, id: null };
    this.fireHeld = false;
    this.interactPressed = false;
    this.weaponPressed = 0;
    this.abilityPressed = { q: false, f: false };
    this.onKey = opts.onKey || (() => {});
    this.isTouch = matchMedia('(pointer: coarse)').matches;
    this.bind();
  }

  bind() {
    this._kd = (e) => {
      const k = e.key;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' ', 'Tab'].includes(k)) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(k.toLowerCase());
      this.onKey(k.toLowerCase(), e);
    };
    this._ku = (e) => this.keys.delete(e.key.toLowerCase());
    this._blur = () => {
      this.keys.clear();
      this.fireHeld = false;
      this.abilityPressed.q = false;
      this.abilityPressed.f = false;
      this.stick.active = false;
      this.stick.x = 0;
      this.stick.y = 0;
    };
    window.addEventListener('keydown', this._kd);
    window.addEventListener('keyup', this._ku);
    window.addEventListener('blur', this._blur);

    const c = this.canvas;
    this._pd = (e) => {
      if (e.button != null && e.button !== 0) return;
      this.pointer.down = true;
      this.pointer.has = true;
      this.pointer.lastMove = performance.now();
      this._setPointer(e);
    };
    this._pu = () => {
      this.pointer.down = false;
    };
    this._pm = (e) => {
      if (e.pointerType === 'touch') return;
      this._setPointer(e);
      this.pointer.lastMove = performance.now();
    };
    c.addEventListener('pointerdown', this._pd);
    window.addEventListener('pointerup', this._pu);
    c.addEventListener('pointermove', this._pm);
    c.addEventListener('contextmenu', (e) => e.preventDefault());

    // جويستيك
    const stick = document.getElementById('joystick');
    const knob = document.getElementById('joystick-knob');
    if (stick && knob) {
      const R = 46;
      const center = () => {
        const r = stick.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, r: r.width / 2 };
      };
      const move = (e) => {
        const c0 = center();
        let dx = e.clientX - c0.x;
        let dy = e.clientY - c0.y;
        const d = Math.hypot(dx, dy);
        const max = Math.min(c0.r - 6, 56);
        if (d > max) {
          dx = (dx / d) * max;
          dy = (dy / d) * max;
        }
        knob.style.transform = `translate(${dx}px, ${dy}px)`;
        const nx = dx / max;
        const ny = dy / max;
        const m = Math.hypot(nx, ny);
        this.stick.x = m > 0.14 ? nx : 0;
        this.stick.y = m > 0.14 ? ny : 0;
        this.stick.active = true;
      };
      const end = () => {
        this.stick.active = false;
        this.stick.x = 0;
        this.stick.y = 0;
        knob.style.transform = 'translate(0px, 0px)';
      };
      stick.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        stick.setPointerCapture(e.pointerId);
        move(e);
      });
      stick.addEventListener('pointermove', (e) => {
        if (this.stick.active) move(e);
      });
      stick.addEventListener('pointerup', end);
      stick.addEventListener('pointercancel', end);
      stick.addEventListener('lostpointercapture', end);
    }

    const fire = document.getElementById('btn-fire');
    if (fire) {
      const on = (e) => {
        e.preventDefault();
        this.fireHeld = true;
      };
      const off = (e) => {
        e.preventDefault();
        this.fireHeld = false;
      };
      fire.addEventListener('pointerdown', on);
      fire.addEventListener('pointerup', off);
      fire.addEventListener('pointercancel', off);
      fire.addEventListener('pointerleave', off);
    }

    const interact = document.getElementById('btn-interact');
    if (interact) {
      interact.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.interactPressed = true;
      });
    }

    // أزرار القدرات (لمس): Q اندفاع، F قدرة الشخصية
    const bindAbilityBtn = (id, key) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.abilityPressed[key] = true;
      });
    };
    bindAbilityBtn('btn-dash', 'q');
    bindAbilityBtn('btn-ability', 'f');

    const sprint = document.getElementById('btn-sprint');
    if (sprint) {
      const on = (e) => {
        e.preventDefault();
        this.keys.add('shift');
        sprint.classList.add('on');
      };
      const off = (e) => {
        if (e) e.preventDefault();
        this.keys.delete('shift');
        sprint.classList.remove('on');
      };
      sprint.addEventListener('pointerdown', on);
      sprint.addEventListener('pointerup', off);
      sprint.addEventListener('pointercancel', off);
      sprint.addEventListener('pointerleave', off);
    }

    // أزرار الأسلحة
    document.querySelectorAll('[data-weapon]').forEach((el) => {
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.weaponPressed = Number(el.dataset.weapon);
      });
    });
  }

  _setPointer(e) {
    const r = this.canvas.getBoundingClientRect();
    this.pointer.x = e.clientX - r.left;
    this.pointer.y = e.clientY - r.top;
  }

  moveVector() {
    let x = 0;
    let y = 0;
    if (this.keys.has('a') || this.keys.has('arrowleft')) x -= 1;
    if (this.keys.has('d') || this.keys.has('arrowright')) x += 1;
    if (this.keys.has('w') || this.keys.has('arrowup')) y -= 1;
    if (this.keys.has('s') || this.keys.has('arrowdown')) y += 1;
    x += this.stick.x;
    y += this.stick.y;
    const m = Math.hypot(x, y);
    if (m > 1) {
      x /= m;
      y /= m;
    }
    return { x, y, mag: Math.min(1, m) };
  }

  get sprint() {
    return this.keys.has('shift');
  }

  get firing() {
    return this.pointer.down || this.fireHeld || this.keys.has(' ');
  }

  consumeInteract() {
    if (this.interactPressed) {
      this.interactPressed = false;
      return true;
    }
    if (this.keys.has('e')) {
      // نمنع التكرار: تحتاج إفلات وإعادة ضغط
      if (!this._eLatch) {
        this._eLatch = true;
        return true;
      }
    } else {
      this._eLatch = false;
    }
    return false;
  }

  consumeWeapon() {
    if (this.weaponPressed) {
      const w = this.weaponPressed;
      this.weaponPressed = 0;
      return w - 1;
    }
    for (let i = 1; i <= 6; i++) {
      if (this.keys.has(String(i))) {
        const key = `w${i}`;
        if (!this._wLatch) this._wLatch = {};
        if (!this._wLatch[key]) {
          this._wLatch[key] = true;
          return i - 1;
        }
      } else if (this._wLatch) {
        this._wLatch[`w${i}`] = false;
      }
    }
    return -1;
  }

  consumeAbility(key) {
    if (this.abilityPressed[key]) {
      this.abilityPressed[key] = false;
      return true;
    }
    if (this.keys.has(key)) {
      if (!this._aLatch) this._aLatch = {};
      if (!this._aLatch[key]) {
        this._aLatch[key] = true;
        return true;
      }
    } else if (this._aLatch) {
      this._aLatch[key] = false;
    }
    return false;
  }

  dispose() {
    window.removeEventListener('keydown', this._kd);
    window.removeEventListener('keyup', this._ku);
    window.removeEventListener('blur', this._blur);
    window.removeEventListener('pointerup', this._pu);
  }
}
