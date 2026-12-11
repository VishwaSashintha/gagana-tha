import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PwaInstallPrompt } from './PwaInstallPrompt';

describe('PWA assets & install prompt', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('includes valid manifest.webmanifest and PNG/SVG icon assets', () => {
    const manifestPath = path.resolve(
      __dirname,
      '../../../public/manifest.webmanifest',
    );
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as {
      name: string;
      display: string;
      icons: { src: string; sizes: string }[];
    };

    expect(manifest.name).toBe('Gagana Tharu BMS');
    expect(manifest.display).toBe('standalone');
    expect(manifest.icons.length).toBeGreaterThanOrEqual(2);

    for (const icon of manifest.icons) {
      const assetPath = path.resolve(
        __dirname,
        '../../../public',
        icon.src.replace(/^\//, ''),
      );
      expect(fs.existsSync(assetPath)).toBe(true);
    }
  });

  it('captures beforeinstallprompt and triggers native install prompt on click', async () => {
    render(<PwaInstallPrompt />);
    expect(screen.queryByRole('region', { name: /install application/i })).toBeNull();

    const promptMock = vi.fn().mockResolvedValue(undefined);
    const installEvent = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
      prompt: () => Promise<void>;
      userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
    };
    installEvent.prompt = promptMock;
    installEvent.userChoice = Promise.resolve({
      outcome: 'accepted',
      platform: 'web',
    });

    fireEvent(window, installEvent);

    const btn = await screen.findByRole('button', { name: /install app/i });
    fireEvent.click(btn);

    await waitFor(() => {
      expect(promptMock).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('region', { name: /install application/i })).toBeNull();
    });
  });

  it('persists dismissal in localStorage when dismissed', async () => {
    render(<PwaInstallPrompt />);

    const installEvent = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
      prompt: () => Promise<void>;
      userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
    };
    installEvent.prompt = vi.fn();
    installEvent.userChoice = Promise.resolve({ outcome: 'dismissed', platform: 'web' });
    fireEvent(window, installEvent);

    const dismissBtn = await screen.findByRole('button', {
      name: /dismiss install prompt/i,
    });
    fireEvent.click(dismissBtn);

    expect(window.localStorage.getItem('gt_pwa_install_dismissed_v1')).toBe('1');
    expect(screen.queryByRole('region', { name: /install application/i })).toBeNull();
  });
});
