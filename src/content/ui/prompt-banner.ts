import { getLanguageLabel } from '@/shared/languages';
import type { DisplayMode } from '@/shared/types';
import { CHROME_UI_ATTR, PROMPT_ROOT_ID } from '../dom/constants';

export interface PromptBannerOptions {
  detectedLang: string;
  targetLang: string;
  displayMode: DisplayMode;
  onAccept: () => void;
  onDismiss: () => void;
  onNeverPrompt: () => void;
  onAlwaysTranslate: () => void;
}

const BANNER_CSS = `
:host {
  all: initial;
}
.ct-card {
  position: fixed;
  top: 16px;
  right: 16px;
  z-index: 2147483647;
  width: 332px;
  max-width: calc(100vw - 32px);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
  background: rgba(255, 255, 255, 0.96);
  color: #0f172a;
  border: 1px solid rgba(15, 23, 42, 0.1);
  border-radius: 14px;
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.14), 0 2px 6px rgba(15, 23, 42, 0.06);
  backdrop-filter: blur(12px);
  padding: 14px 16px;
  box-sizing: border-box;
  animation: ct-slide-in 0.22s cubic-bezier(0.16, 1, 0.3, 1);
}
@media (prefers-color-scheme: dark) {
  .ct-card {
    background: rgba(24, 24, 27, 0.94);
    color: #f4f4f5;
    border-color: rgba(255, 255, 255, 0.14);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
  }
}
@keyframes ct-slide-in {
  from {
    opacity: 0;
    transform: translateY(-10px) scale(0.97);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}
.ct-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}
.ct-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}
.ct-badge {
  width: 24px;
  height: 24px;
  border-radius: 7px;
  background: linear-gradient(135deg, #2563eb, #6d28d9);
  color: #fff;
  font-size: 12px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.ct-title {
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.35;
}
.ct-close {
  border: none;
  background: transparent;
  color: inherit;
  opacity: 0.55;
  cursor: pointer;
  font-size: 18px;
  line-height: 1;
  padding: 2px 4px;
  border-radius: 6px;
}
.ct-close:hover {
  opacity: 1;
  background: rgba(128, 128, 128, 0.14);
}
.ct-desc {
  margin: 7px 0 12px;
  font-size: 12.5px;
  line-height: 1.45;
  opacity: 0.78;
}
.ct-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.ct-btn-primary {
  flex: 1;
  border: none;
  background: #2563eb;
  color: #fff;
  font-size: 12.5px;
  font-weight: 600;
  padding: 7px 12px;
  border-radius: 8px;
  cursor: pointer;
  transition: background 0.15s ease;
}
.ct-btn-primary:hover {
  background: #1d4ed8;
}
.ct-btn-secondary {
  border: 1px solid rgba(128, 128, 128, 0.28);
  background: transparent;
  color: inherit;
  font-size: 12.5px;
  font-weight: 500;
  padding: 7px 11px;
  border-radius: 8px;
  cursor: pointer;
}
.ct-btn-secondary:hover {
  background: rgba(128, 128, 128, 0.1);
}
.ct-footer {
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid rgba(128, 128, 128, 0.16);
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.ct-link {
  border: none;
  background: transparent;
  color: inherit;
  opacity: 0.65;
  font-size: 11.5px;
  cursor: pointer;
  padding: 0;
}
.ct-link:hover {
  opacity: 1;
  text-decoration: underline;
}
`;

export class PromptBanner {
  private host: HTMLElement | null = null;
  private keyHandler: ((e: KeyboardEvent) => void) | null = null;

  show(options: PromptBannerOptions): void {
    this.hide();

    const host = document.createElement('div');
    host.id = PROMPT_ROOT_ID;
    host.setAttribute(CHROME_UI_ATTR, 'prompt');
    host.setAttribute('translate', 'no');
    host.className = 'notranslate';

    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = BANNER_CSS;
    shadow.appendChild(style);

    const card = document.createElement('div');
    card.className = 'ct-card';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', '网页翻译提示');

    const header = document.createElement('div');
    header.className = 'ct-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'ct-title-wrap';

    const badge = document.createElement('span');
    badge.className = 'ct-badge';
    badge.textContent = '译';

    const title = document.createElement('div');
    title.className = 'ct-title';
    title.textContent = `检测到网页主要为${getLanguageLabel(options.detectedLang)}`;

    titleWrap.append(badge, title);

    const closeBtn = document.createElement('button');
    closeBtn.className = 'ct-close';
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', '关闭提示');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => {
      this.hide();
      options.onDismiss();
    });

    header.append(titleWrap, closeBtn);

    const desc = document.createElement('div');
    desc.className = 'ct-desc';
    const modeLabel = options.displayMode === 'bilingual' ? '双语对照' : '译文替换';
    desc.textContent = `是否实时翻译为${getLanguageLabel(options.targetLang)}？（${modeLabel}）`;

    const actions = document.createElement('div');
    actions.className = 'ct-actions';

    const acceptBtn = document.createElement('button');
    acceptBtn.className = 'ct-btn-primary';
    acceptBtn.type = 'button';
    acceptBtn.textContent = '立即翻译';
    acceptBtn.addEventListener('click', () => {
      this.hide();
      options.onAccept();
    });

    const dismissBtn = document.createElement('button');
    dismissBtn.className = 'ct-btn-secondary';
    dismissBtn.type = 'button';
    dismissBtn.textContent = '暂不';
    dismissBtn.addEventListener('click', () => {
      this.hide();
      options.onDismiss();
    });

    actions.append(acceptBtn, dismissBtn);

    const footer = document.createElement('div');
    footer.className = 'ct-footer';

    const alwaysBtn = document.createElement('button');
    alwaysBtn.className = 'ct-link';
    alwaysBtn.type = 'button';
    alwaysBtn.textContent = '总是翻译此网站';
    alwaysBtn.addEventListener('click', () => {
      this.hide();
      options.onAlwaysTranslate();
    });

    const neverBtn = document.createElement('button');
    neverBtn.className = 'ct-link';
    neverBtn.type = 'button';
    neverBtn.textContent = '此网站不再提示';
    neverBtn.addEventListener('click', () => {
      this.hide();
      options.onNeverPrompt();
    });

    footer.append(alwaysBtn, neverBtn);
    card.append(header, desc, actions, footer);
    shadow.appendChild(card);

    (document.documentElement || document.body).appendChild(host);
    this.host = host;

    this.keyHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        this.hide();
        options.onDismiss();
      }
    };
    window.addEventListener('keydown', this.keyHandler);
  }

  hide(): void {
    if (this.keyHandler) {
      window.removeEventListener('keydown', this.keyHandler);
      this.keyHandler = null;
    }
    if (this.host && this.host.parentNode) {
      this.host.parentNode.removeChild(this.host);
    }
    this.host = null;
  }
}
