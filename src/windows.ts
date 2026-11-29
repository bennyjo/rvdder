/**
 * Tracks the app's windows for a session: gives each one a stable ID, such as w2, in the order it opened,
 * and holds the window that commands act on.
 */
import { setTimeout as delay } from 'node:timers/promises';
import type { Page } from 'playwright-core';

export interface AppWindow {
  id: string;
  page: Page;
}

const ID = /^w\d+$/;
// A renderer that's busy never answers a title request, which would hold up every later command.
const TITLE_TIMEOUT_MS = 2_000;

export class Windows {
  private readonly ids = new Map<Page, string>();
  private current: AppWindow;

  constructor(first: Page, private readonly onAdd: (page: Page) => void = () => {}) {
    this.current = { id: this.add(first), page: first };
  }

  /** Gives a window its ID, unless it has one already. */
  add(page: Page): string {
    let id = this.ids.get(page);
    if (!id) {
      id = `w${this.ids.size + 1}`;
      this.ids.set(page, id);
      this.onAdd(page);
    }
    return id;
  }

  /** The window that commands act on. It can be closed. */
  get target(): AppWindow {
    return this.current;
  }

  /** The windows that are still open, in the order they opened. */
  open(): AppWindow[] {
    return [...this.ids].filter(([page]) => !page.isClosed()).map(([page, id]) => ({ id, page }));
  }

  /** Makes an open window the target of later commands, once it has loaded its first page. */
  async select(id: string): Promise<AppWindow> {
    if (!ID.test(id))
      throw new Error(`"${id}" isn't a window ID. Use an ID such as w2 from "rvdder windows".`);
    const window = this.open().find(window => window.id === id);
    if (!window)
      throw new Error(`There's no open window ${id}. Run "rvdder windows" to list the open windows.`);
    try {
      await window.page.waitForURL(url => url.href !== 'about:blank', { waitUntil: 'commit' });
    } catch (error) {
      throw new Error(`Window ${id} hasn't loaded a page yet. Run "rvdder window ${id}" again in a moment.`, { cause: error });
    }
    this.current = window;
    return window;
  }

  /** Describes a window on one line, by its ID, title, and URL, such as `w2 "Main" file:///app/main.html`. */
  async describe(window: AppWindow): Promise<string> {
    const title = await Promise.race([window.page.title().catch(() => ''), delay(TITLE_TIMEOUT_MS, '')]);
    return `${window.id} ${JSON.stringify(title)} ${window.page.url()}`;
  }

  /** Describes each window on its own line, and marks the target. */
  async list(windows: AppWindow[] = this.open()): Promise<string[]> {
    return Promise.all(windows.map(async window =>
      `${await this.describe(window)}${window.page === this.current.page ? ' (current)' : ''}`));
  }
}
