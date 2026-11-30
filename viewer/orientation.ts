type LockableOrientation = ScreenOrientation & {
  lock?: (orientation: 'landscape') => Promise<void>;
};

export const mobileLandscapeQuery = '(orientation: landscape) and (pointer: coarse), (orientation: landscape) and (max-height: 540px)';

export function installOrientationControl(
  root: HTMLElement,
  button: HTMLButtonElement,
  status: HTMLElement,
  signal: AbortSignal,
) {
  const landscape = window.matchMedia('(orientation: landscape)');
  const orientation = screen.orientation as LockableOrientation | undefined;
  let locked = false;

  const update = () => {
    if (locked && document.fullscreenElement !== root) {
      locked = false;
      orientation?.unlock?.();
    }
    const label = locked ? 'Sair da orientação paisagem' : 'Girar para paisagem';
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-pressed', String(locked));
    button.title = label;
    if (landscape.matches) status.textContent = '';
  };

  button.onclick = async () => {
    if (locked) {
      locked = false;
      orientation?.unlock?.();
      if (document.fullscreenElement === root) await document.exitFullscreen();
      update();
      return;
    }
    status.textContent = '';
    if (!orientation?.lock) {
      if (!landscape.matches) status.textContent = 'Gire o celular para o modo paisagem.';
      return;
    }

    button.disabled = true;
    try {
      if (document.fullscreenElement !== root && root.requestFullscreen) await root.requestFullscreen();
      await orientation.lock('landscape');
      locked = true;
      update();
    } catch {
      if (!landscape.matches) status.textContent = 'Gire o celular para o modo paisagem.';
    } finally {
      button.disabled = false;
    }
  };
  landscape.addEventListener('change', update, { signal });
  document.addEventListener('fullscreenchange', update, { signal });
  signal.addEventListener('abort', () => { if (locked) orientation?.unlock?.(); }, { once: true });
  update();
}
