import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import CfilesFileBrowser from '../../vue/CfilesFileBrowser.vue';
import CfilesItemForm from '../../vue/CfilesItemForm.vue';
import ConflictDialog from '../../vue/browser/ConflictDialog.vue';
import FilterBar from '@core/vue/FilterBar.vue';
import { browserProps, fileRow, folderRow, insideFolder, results, topLevel } from './support/fixtures.mjs';
import { keyOf } from '../../vue/browser/api';

// The browser listens on `window` (popstate) and `document` (Escape): leaving instances mounted
// would let one test's browser answer another test's events.
enableAutoUnmount(afterEach);

const browser = (listing, over = {}) => mount(CfilesFileBrowser, { props: browserProps(listing, over) });

/** Three items, for anything about order. */
const three = () => [folderRow(), fileRow(), fileRow({ id: 22, contentId: 202, recordId: 1202, title: 'Brief.pdf' })];

const fileDrag = (files = [new File(['x'], 'a.txt')]) => ({
    dataTransfer: { types: ['Files'], files, dropEffect: 'none', setData: vi.fn() },
});
const itemDrag = () => ({
    dataTransfer: { types: ['text/plain'], files: [], dropEffect: 'none', effectAllowed: 'all', setData: vi.fn() },
});

const tile = (wrapper, key) => wrapper.find(`.tile[data-key="${key}"]`);
const pending = () => new Promise(() => {});

/** A promise the test settles when it wants to, for requests that overlap. */
const deferred = () => {
    const d = {};
    d.promise = new Promise((resolve, reject) => {
        d.resolve = resolve;
        d.reject = reject;
    });
    return d;
};

/**
 * `client.get` answering each listing request with the next of the given deferreds — and the
 * name check before an upload (`/conflicts`) at once, with no name taken.
 */
const queuedGets = (...queue) => {
    globalThis.humhubStubs.client.get = vi.fn((url) => (url.includes('/conflicts') ? Promise.resolve({ conflicts: [] }) : queue.shift().promise));
};

/** The listing requests made, without the name check before an upload. */
const listingCalls = () => globalThis.humhubStubs.client.get.mock.calls.filter(([url]) => !url.includes('/conflicts'));

const statusMessages = () => {
    const reported = [];
    globalThis.humhub.require('ui.status').setHandler((entry) => reported.push(entry));
    return reported;
};

describe('CfilesFileBrowser', () => {
    beforeEach(() => {
        globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve(topLevel()));
        globalThis.humhubStubs.client.post = vi.fn(() => Promise.resolve({ results: [], errors: [] }));
        // PATCH (the view preference) goes through the bridge's ajax().
        globalThis.humhubStubs.client.ajax = vi.fn(() => Promise.resolve({ view: 'tiles' }));
        globalThis.humhubStubs.logCalls.error.length = 0;
        window.history.replaceState({}, '', '/s/x/cfiles/browse/index');
    });

    describe('mounting', () => {
        it('paints the embedded page without asking the server', () => {
            const wrapper = browser(topLevel());

            expect(wrapper.findAll('.cfiles-row')).toHaveLength(2);
            expect(globalThis.humhubStubs.client.get).not.toHaveBeenCalled();
        });

        // The top level has no folder record, so `folder` is null in the payload — nothing may
        // assume an object there.
        it('treats a null folder as the container top level', () => {
            const wrapper = browser(topLevel());

            expect(wrapper.vm.folderId).toBeNull();
            expect(wrapper.find('a.path-bar-root').attributes('aria-label')).toBe('Files');
            expect(wrapper.findAll('.breadcrumb-item + .breadcrumb-item > a')).toHaveLength(0);
            expect(wrapper.find('.breadcrumb-item.active > span').exists()).toBe(false);
        });

        it('reports the open folder when there is one', () => {
            const wrapper = browser(insideFolder([fileRow()]));

            expect(wrapper.vm.folderId).toBe(9);
            expect(wrapper.find('a.path-bar-root').attributes('aria-label')).toBe('Files');
            expect(wrapper.findAll('.breadcrumb-item + .breadcrumb-item > a').map((c) => c.text())).toEqual(['test123']);
            expect(wrapper.find('.breadcrumb-item.active > span').text()).toBe('sgadgasdg');
            // The crumbs link where the browser would: `?fid=`, not the payload's own URL.
            expect(wrapper.find('.breadcrumb-item + .breadcrumb-item > a').attributes('href')).toBe('/s/x/cfiles/browse/index?fid=7');
        });

        it('renders the empty state instead of a list when the folder is empty', () => {
            const wrapper = browser(topLevel([]));

            expect(wrapper.find('.cfiles-list').exists()).toBe(false);
            expect(wrapper.find('.cfiles-empty').exists()).toBe(true);
        });

        it('names its hidden file picker, which accessibility checkers inspect too', () => {
            const wrapper = browser(topLevel());

            expect(wrapper.find('input[type="file"]').attributes('aria-label')).toBe('Upload files');
        });
    });

    describe('navigation', () => {
        it('loads the folder and mirrors it into the URL without navigating', async () => {
            const wrapper = browser(topLevel());
            globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve(insideFolder([])));

            await wrapper.find('.cfiles-row a').trigger('click');
            await flushPromises();

            expect(globalThis.humhubStubs.client.get.mock.calls[0][0]).toContain('/5/items');
            expect(globalThis.humhubStubs.client.get.mock.calls[0][0]).toContain('parentFolderId=11');
            expect(window.location.search).toContain('fid=11');
            // Pushed without a `container` key, which is what keeps jquery.pjax's own popstate
            // handler from claiming the entry (see navigationMixin).
            expect(window.history.state.cfiles).toEqual({ folderId: 11 });
        });

        it('goes back to the top level on popstate', async () => {
            const wrapper = browser(insideFolder([]));
            globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve(topLevel()));

            window.history.replaceState({}, '', '/s/x/cfiles/browse/index?fid=0');
            window.dispatchEvent(new Event('popstate'));
            await flushPromises();

            expect(globalThis.humhubStubs.client.get).toHaveBeenCalled();
            expect(globalThis.humhubStubs.client.get.mock.calls[0][0]).not.toContain('parentFolderId=');
        });

        it('goes up through the path bar', async () => {
            const wrapper = browser(insideFolder([]));
            globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve(topLevel()));

            await wrapper.find('a.path-bar-root').trigger('click');
            await flushPromises();

            expect(globalThis.humhubStubs.client.get.mock.calls[0][0]).not.toContain('parentFolderId=');
            expect(window.location.search).toContain('fid=0');
        });

        // The tile grid slides a level in by `level`; it has to change together with the
        // items, or the new pane slides in showing the old level's tiles.
        it('switches the level together with its items, forward going down and back going up', async () => {
            const wrapper = browser(topLevel());
            globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve(insideFolder([fileRow()])));

            wrapper.vm.open(9);
            expect(wrapper.vm.level).toBe(0);
            await flushPromises();

            expect(wrapper.vm.level).toBe(9);
            expect(wrapper.vm.direction).toBe('forward');
            expect(wrapper.vm.items.map((i) => i.id)).toEqual([21]);

            globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve(topLevel()));
            wrapper.vm.open(null);
            await flushPromises();

            expect(wrapper.vm.level).toBe(0);
            expect(wrapper.vm.direction).toBe('back');
        });

        it('keeps folder links as real hrefs so they can be opened in a new tab', () => {
            const wrapper = browser(topLevel());

            expect(wrapper.find('.cfiles-row a').attributes('href'))
                .toBe('/s/x/cfiles/browse/index?fid=11');
        });

        it('lets a modified click through to the browser', async () => {
            const wrapper = browser(topLevel());

            // Not prevented on purpose, so jsdom would try to follow the href and log "Not
            // implemented: navigation" - block that above the row (as the core's pathBar test
            // does at the document; this wrapper is not attached to it); what is asserted is
            // the browser's own reaction.
            const block = (e) => e.preventDefault();
            wrapper.element.addEventListener('click', block);
            await wrapper.find('.cfiles-row a').trigger('click', { metaKey: true });
            wrapper.element.removeEventListener('click', block);

            expect(globalThis.humhubStubs.client.get).not.toHaveBeenCalled();
        });
    });

    // Latest request wins: a response that was overtaken by a newer request is dropped.
    describe('focus', () => {
        // The row that held the focus is gone with the level it was on.
        it('puts the focus on the open folder in the path after opening a folder from the list', async () => {
            globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve(insideFolder([fileRow({ parentFolderId: 11 })])));
            const wrapper = mount(CfilesFileBrowser, { props: browserProps(topLevel()), attachTo: document.body });

            const link = wrapper.find('.cfiles-row .cfiles-row-name a');
            link.element.focus();
            await link.trigger('click');
            await flushPromises();

            expect(document.activeElement.closest('[aria-current="page"]').textContent.trim()).toBe('sgadgasdg');
            expect(wrapper.find('.path-bar').element.contains(document.activeElement)).toBe(true);
        });

        it('puts the focus on the level reached through the path bar', async () => {
            globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve(insideFolder([], {
                folder: folderRow({ id: 7, title: 'test123' }),
                path: [{ id: 7, title: 'test123', url: '/s/x/cfiles/browse/index?fid=7' }],
            })));
            const wrapper = mount(CfilesFileBrowser, { props: browserProps(insideFolder([fileRow({ parentFolderId: 9 })])), attachTo: document.body });

            // The link to the parent, which becomes the current level — no link anymore.
            const crumb = wrapper.find('.path-bar a[title="test123"]');
            crumb.element.focus();
            await crumb.trigger('click');
            await flushPromises();

            expect(document.activeElement.closest('[aria-current="page"]').textContent.trim()).toBe('test123');
        });

        // The selection menu that had the focus is gone with the selection.
        it('puts the focus on the open level when the selection is cleared from its menu', async () => {
            const wrapper = mount(CfilesFileBrowser, { props: browserProps(topLevel()), attachTo: document.body });

            await wrapper.find('.cfiles-row input[type="checkbox"]').trigger('click');
            const clear = wrapper.findAll('.selection-menu .dropdown-item').find((entry) => entry.text() === 'Clear selection');
            clear.element.focus();
            await clear.trigger('click');
            await flushPromises();

            expect(wrapper.vm.selection).toEqual([]);
            expect(document.activeElement).toBe(wrapper.find('.path-bar-root').element);
        });

        // A reload, a popstate, a page of the browser opened from outside: the focus is the
        // user's, wherever it is.
        it('leaves the focus alone when the level changed without the user going there in the browser', async () => {
            const wrapper = mount(CfilesFileBrowser, { props: browserProps(topLevel()), attachTo: document.body });
            const elsewhere = document.body.appendChild(document.createElement('button'));
            elsewhere.focus();

            await wrapper.vm.reload();
            await flushPromises();

            expect(document.activeElement).toBe(elsewhere);
            elsewhere.remove();
        });
    });

    describe('overlapping loads', () => {
        it('shows the later of two overlapping loads even when the earlier answers last', async () => {
            const first = deferred();
            const second = deferred();
            queuedGets(first, second);
            const wrapper = browser(topLevel());

            wrapper.vm.open(7);
            wrapper.vm.open(9);
            second.resolve(insideFolder([fileRow()]));
            await flushPromises();
            first.resolve(topLevel([folderRow({ id: 7 })]));
            await flushPromises();

            expect(wrapper.vm.folderId).toBe(9);
            expect(wrapper.vm.items.map((i) => i.id)).toEqual([21]);
            expect(window.location.search).toContain('fid=9');
            expect(wrapper.vm.loading).toBe(false);
        });

        it('stays loading until the latest load is in', async () => {
            const first = deferred();
            const second = deferred();
            queuedGets(first, second);
            const wrapper = browser(topLevel());

            wrapper.vm.open(7);
            wrapper.vm.open(9);
            first.resolve(topLevel([folderRow({ id: 7 })]));
            await flushPromises();

            expect(wrapper.vm.loading).toBe(true);
            expect(wrapper.vm.folderId).toBeNull();

            second.resolve(insideFolder([]));
            await flushPromises();
            expect(wrapper.vm.folderId).toBe(9);
        });

        it('ignores the failure of an overtaken load', async () => {
            const first = deferred();
            const second = deferred();
            queuedGets(first, second);
            const wrapper = browser(topLevel());

            wrapper.vm.open(7);
            wrapper.vm.open(9);
            second.resolve(insideFolder([]));
            await flushPromises();
            first.reject(new Error('gone'));
            await flushPromises();

            expect(globalThis.humhubStubs.logCalls.error).toHaveLength(0);
            expect(wrapper.vm.folderId).toBe(9);
        });

        it('does not revert a sort change made while a load was in flight', async () => {
            const first = deferred();
            const second = deferred();
            queuedGets(first, second);
            const wrapper = browser(topLevel());

            wrapper.vm.setView('tiles');
            wrapper.vm.onFilters({ sort: 'newest' });
            expect(globalThis.humhubStubs.client.get.mock.calls[1][0]).toContain('sort=newest');

            second.resolve(topLevel(undefined, { view: 'tiles', sort: 'newest' }));
            await flushPromises();
            first.resolve(topLevel(undefined, { view: 'tiles' }));
            await flushPromises();

            expect(wrapper.vm.sort).toBe('newest');
            expect(wrapper.vm.view).toBe('tiles');
        });

        // A reload while a folder is still opening reloads THAT folder, and still gets it
        // into the address bar.
        it('reloads the folder being opened, not the one it is leaving', async () => {
            const first = deferred();
            const second = deferred();
            queuedGets(first, second);
            const wrapper = browser(topLevel());

            wrapper.vm.open(11);
            wrapper.vm.onFilters({ sort: 'newest' });
            expect(globalThis.humhubStubs.client.get.mock.calls[1][0]).toContain('parentFolderId=11');

            second.resolve(insideFolder([], { folder: folderRow(), path: [{ id: 11, title: 'Entwürfe' }] }));
            await flushPromises();

            expect(wrapper.vm.folderId).toBe(11);
            expect(window.location.search).toContain('fid=11');
        });

        it('shows the folder popstate asked for, even while another is loading', async () => {
            const first = deferred();
            const second = deferred();
            queuedGets(first, second);
            const wrapper = browser(topLevel());

            wrapper.vm.open(11);
            window.history.replaceState({}, '', '/s/x/cfiles/browse/index?fid=0');
            window.dispatchEvent(new Event('popstate'));
            expect(globalThis.humhubStubs.client.get).toHaveBeenCalledTimes(2);

            second.resolve(topLevel());
            await flushPromises();
            first.resolve(insideFolder([], { folder: folderRow() }));
            await flushPromises();

            expect(wrapper.vm.folderId).toBeNull();
            expect(window.location.search).toContain('fid=0');
        });

        it('drops a further page that belongs to a level no longer open', async () => {
            const more = deferred();
            const opened = deferred();
            queuedGets(more, opened);
            const wrapper = browser(topLevel([folderRow()], { pages: 2 }));

            wrapper.vm.loadMore();
            wrapper.vm.open(9);
            opened.resolve(insideFolder([]));
            await flushPromises();
            more.resolve(topLevel([fileRow()], { page: 2, pages: 2 }));
            await flushPromises();

            expect(wrapper.vm.folderId).toBe(9);
            expect(wrapper.vm.items).toEqual([]);
            expect(wrapper.vm.page).toBe(1);
            expect(wrapper.vm.loadingMore).toBe(false);
        });
        it('leaves no further page loading when an open fails after it', async () => {
            const more = deferred();
            const opened = deferred();
            queuedGets(more, opened);
            const wrapper = browser(topLevel([folderRow()], { pages: 2 }));

            wrapper.vm.loadMore();
            wrapper.vm.open(9);
            opened.reject(new Error('gone'));
            await flushPromises();
            more.resolve(topLevel([fileRow()], { page: 2, pages: 2 }));
            await flushPromises();

            expect(wrapper.vm.loadingMore).toBe(false);
            expect(wrapper.vm.page).toBe(1);
        });

        // An item added to the level since the first page pushes the rows down by one: the
        // last row of the first page comes again as the first of the next.
        it('appends no row of a further page that is already shown', async () => {
            globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve(topLevel(
                [fileRow(), fileRow({ id: 22, title: 'Zweite.pdf' })],
                { page: 2, pages: 2 },
            )));
            const wrapper = browser(topLevel([folderRow(), fileRow()], { pages: 2 }));

            wrapper.vm.loadMore();
            await flushPromises();

            expect(wrapper.vm.items.map(keyOf)).toEqual(['folder:11', 'file:21', 'file:22']);
        });

        // The reload replaces the rows the further page would be appended to.
        it('does not load a further page while the level reloads', async () => {
            globalThis.humhubStubs.client.get = vi.fn(pending);
            const wrapper = browser(topLevel([folderRow()], { pages: 2 }));

            wrapper.vm.reload();
            wrapper.vm.loadMore();

            expect(globalThis.humhubStubs.client.get).toHaveBeenCalledTimes(1);
            expect(wrapper.vm.loadingMore).toBe(false);
        });

        it('adds no history entry for the level the URL already names', async () => {
            window.history.replaceState({}, '', '/s/x/cfiles/browse/index?fid=0');
            const wrapper = browser(topLevel());
            const entries = window.history.length;

            wrapper.vm.open(null);
            await flushPromises();

            expect(window.history.length).toBe(entries);
        });
    });

    describe('leaving the page', () => {
        // PJAX swaps the page while a folder is still loading: what answers then is no longer
        // this page's, and must not write to the history of the page that replaced it.
        it('pushes no entry for a load that answers after the browser is gone', async () => {
            const load = deferred();
            queuedGets(load);
            const wrapper = browser(topLevel());

            wrapper.vm.open(7);
            wrapper.unmount();
            window.history.pushState({}, '', '/dashboard');
            load.resolve(insideFolder([]));
            await flushPromises();

            expect(window.location.pathname + window.location.search).toBe('/dashboard');
        });
    });

    describe('selection and bulk actions', () => {
        it('collects the selected rows and moves them to the top level', async () => {
            const wrapper = browser(insideFolder([fileRow({ parentFolderId: 9 })]));

            await wrapper.find('.cfiles-row input[type="checkbox"]').trigger('click');
            expect(wrapper.vm.selection).toEqual(['file:21']);

            wrapper.vm.moveTo(null, wrapper.vm.selectedItems);
            await flushPromises();

            const [url, cfg] = globalThis.humhubStubs.client.post.mock.calls[0];
            expect(url).toContain('cfiles/items/move');
            expect(cfg.data).toEqual({
                containerId: 5,
                items: [{ type: 'file', id: 21 }],
                parentFolderId: null,
            });
        });

        // Moving something to where it already is costs nothing and must not round-trip.
        it('does not move anything to the level it is already on', async () => {
            const wrapper = browser(topLevel());

            wrapper.vm.moveTo(null, [fileRow()]);
            await flushPromises();

            expect(globalThis.humhubStubs.client.post).not.toHaveBeenCalled();
        });

        it('deletes the selection once confirmed', async () => {
            globalThis.humhubStubs.modal.confirm = vi.fn(() => Promise.resolve(true));
            const wrapper = browser(topLevel());

            wrapper.vm.confirmDelete([fileRow()]);
            await flushPromises();

            const [url, cfg] = globalThis.humhubStubs.client.post.mock.calls[0];
            expect(url).toContain('cfiles/items/delete');
            expect(cfg.data).toEqual({ items: [{ type: 'file', id: 21 }] });
        });

        it('says why nothing was deleted, and shows the level as it is now', async () => {
            globalThis.humhubStubs.modal.confirm = vi.fn(() => Promise.resolve(true));
            globalThis.humhubStubs.client.post = vi.fn(() => Promise.resolve({
                results: [],
                errors: [{ type: 'file', id: 21, title: 'Plan.pdf', messages: ['Could not delete the item!'] }],
            }));
            const reported = statusMessages();
            const wrapper = browser(topLevel());

            wrapper.vm.confirmDelete([fileRow()]);
            await flushPromises();

            expect(reported.at(-1).message).toBe('Plan.pdf: Could not delete the item!');
            expect(globalThis.humhubStubs.logCalls.error).toHaveLength(0);
            expect(globalThis.humhubStubs.client.get).toHaveBeenCalled();
        });

        // The server may have deleted part of the selection before it failed.
        it('shows the level as it is now after a delete failed', async () => {
            globalThis.humhubStubs.modal.confirm = vi.fn(() => Promise.resolve(true));
            globalThis.humhubStubs.client.post = vi.fn(() => Promise.reject({ status: 500 }));
            const wrapper = browser(topLevel());

            wrapper.vm.confirmDelete([fileRow()]);
            await flushPromises();

            expect(globalThis.humhubStubs.logCalls.error).toHaveLength(1);
            expect(globalThis.humhubStubs.client.get).toHaveBeenCalled();
        });

        it('says in the move dialog why nothing was moved', async () => {
            globalThis.humhubStubs.client.post = vi.fn(() => Promise.resolve({
                results: [],
                errors: [{ type: 'file', id: 21, title: 'Plan.pdf', messages: ['A file with that name already exists in this folder.'] }],
            }));
            const wrapper = browser(insideFolder([fileRow({ parentFolderId: 9 })]));

            wrapper.vm.openMove(wrapper.vm.items);
            wrapper.vm.moveTo(null, wrapper.vm.items);
            await flushPromises();

            expect(wrapper.vm.showMove).toBe(true);
            expect(wrapper.vm.moveError).toBe('Plan.pdf: A file with that name already exists in this folder.');
        });

        it('says in the move dialog that the move failed, also when the server gave no reason', async () => {
            globalThis.humhubStubs.client.post = vi.fn(() => Promise.reject({ status: 500 }));
            const wrapper = browser(insideFolder([fileRow({ parentFolderId: 9 })]));

            wrapper.vm.openMove(wrapper.vm.items);
            wrapper.vm.moveTo(null, wrapper.vm.items);
            await flushPromises();

            expect(wrapper.vm.showMove).toBe(true);
            expect(wrapper.vm.moveError).toBeTruthy();
        });

        it('opens the folder dialog on the open folder', async () => {
            const wrapper = browser(insideFolder([fileRow({ parentFolderId: 9 })]));

            wrapper.vm.openMove(wrapper.vm.items);
            await flushPromises();

            expect(wrapper.findComponent({ name: 'MoveDialog' }).props('currentPath')).toEqual(wrapper.vm.path);
            expect(wrapper.vm.path.length).toBeGreaterThan(0);
        });

        it('copies the selection into the folder chosen in the dialog', async () => {
            const reported = statusMessages();
            globalThis.humhubStubs.client.post = vi.fn(() => Promise.resolve({ results: [{ type: 'file', id: 99 }], errors: [] }));
            const wrapper = browser(topLevel());

            wrapper.vm.openCopy([fileRow()]);
            await flushPromises();
            expect(wrapper.findComponent({ name: 'MoveDialog' }).props('mode')).toBe('copy');

            wrapper.findComponent({ name: 'MoveDialog' }).vm.$emit('confirm', 11);
            await flushPromises();

            const [url, cfg] = globalThis.humhubStubs.client.post.mock.calls[0];
            expect(url).toContain('cfiles/items/copy');
            expect(cfg.data).toEqual({ containerId: 5, items: [{ type: 'file', id: 21 }], parentFolderId: 11 });
            expect(wrapper.vm.showMove).toBe(false);
            expect(reported.at(-1).message).toBe('1 item copied');
            expect(globalThis.humhubStubs.client.get).toHaveBeenCalled();
        });

        // Unlike a move, a copy next to the original is something: `plan(1).txt`.
        it('copies to the level the items are on', async () => {
            const wrapper = browser(topLevel());

            wrapper.vm.copyTo(null, [fileRow()]);
            await flushPromises();

            expect(globalThis.humhubStubs.client.post.mock.calls[0][0]).toContain('cfiles/items/copy');
        });

        it('says in the dialog why nothing was copied', async () => {
            globalThis.humhubStubs.client.post = vi.fn(() => Promise.resolve({
                results: [],
                errors: [{ type: 'folder', id: 11, title: 'Entwürfe', messages: ['Folder Entwürfe can\'t be copied into itself!'] }],
            }));
            const wrapper = browser(topLevel());

            wrapper.vm.openCopy([folderRow()]);
            wrapper.vm.copyTo(11, [folderRow()]);
            await flushPromises();

            expect(wrapper.vm.showMove).toBe(true);
            expect(wrapper.vm.moveError).toBe('Entwürfe: Folder Entwürfe can\'t be copied into itself!');
        });

        it('deletes nothing when the confirmation is declined', async () => {
            globalThis.humhubStubs.modal.confirm = vi.fn(() => Promise.resolve(false));
            const wrapper = browser(topLevel());

            wrapper.vm.confirmDelete([fileRow()]);
            await flushPromises();

            expect(globalThis.humhubStubs.client.post).not.toHaveBeenCalled();
        });
    });

    describe('edit deep link', () => {
        // A stream entry's Edit control links here instead of loading a form of its own.
        it('opens the dialog for the item the link names', () => {
            const wrapper = browser(topLevel(), { editKey: 'file:21' });

            expect(wrapper.vm.showEdit).toBe(true);
            expect(wrapper.vm.editItem.title).toBe('Angebot.pdf');
        });

        it('opens nothing when the link names something that is not on this page', () => {
            const wrapper = browser(topLevel(), { editKey: 'file:999' });

            expect(wrapper.vm.showEdit).toBe(false);
        });

        it('opens nothing without a link', () => {
            expect(browser(topLevel()).vm.showEdit).toBe(false);
        });

        // Its Topics field offers the topics of the item's container.
        it('hands the dialog the container of the item', async () => {
            const wrapper = browser(topLevel(), { editKey: 'file:21' });
            await flushPromises();

            expect(wrapper.findComponent(CfilesItemForm).props('contentContainerId')).toBe(5);
        });
    });

    /**
     * `UiModal` teleports its dialog onto the real `document.body`, so the field is looked up
     * there rather than inside the wrapper — and these wait for the modal's `opened`, because
     * the dialog focuses itself first (that is what makes Escape and the tab ring work).
     */
    describe('creating a folder', () => {
        it('preselects the visibility a new item of the open level gets', async () => {
            const wrapper = browser(insideFolder([], { newItemVisibility: 'private' }));

            wrapper.vm.showCreate = true;
            await flushPromises();

            expect(wrapper.findComponent(CfilesItemForm).props('defaultVisibility')).toBe('private');
        });

        it('takes that of the level it went to', async () => {
            globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve(insideFolder([], { newItemVisibility: 'private' })));
            const wrapper = browser(topLevel());

            await wrapper.vm.open(9);
            wrapper.vm.showCreate = true;
            await flushPromises();

            expect(wrapper.findComponent(CfilesItemForm).props('defaultVisibility')).toBe('private');
        });
    });

    describe('dialog focus', () => {
        // Asserted on the focused element itself rather than by looking the field up: modals
        // are teleported onto the shared document.body, where earlier tests leave theirs.
        it('puts the cursor in the title field when the create dialog opens', async () => {
            const wrapper = browser(topLevel());

            wrapper.vm.showCreate = true;
            await flushPromises();

            expect(document.activeElement.getAttribute('name')).toBe('title');
            expect(document.activeElement.value).toBe('');
        });

        it('does the same for the rename dialog', async () => {
            browser(topLevel(), { editKey: 'file:21' });

            await flushPromises();

            expect(document.activeElement.getAttribute('name')).toBe('title');
            expect(document.activeElement.value).toBe('Angebot.pdf');
        });
    });

    // The row menu's own entries are defined by the browser, not the row: the browser is what
    // knows how to open, edit, move and delete an item.
    // Went through a hand-rolled XMLHttpRequest once, which silently failed every upload: the
    // CSRF token comes from Yii's ajax prefilter on the platform client, and there is no
    // csrf-token meta tag on a HumHub page to read it from.
    describe('after a change in the level shown', () => {
        const page1 = () => [folderRow(), fileRow()];
        const brief = () => fileRow({ id: 22, contentId: 202, recordId: 1202, title: 'Brief.pdf' });
        const notes = () => fileRow({ id: 24, contentId: 204, recordId: 1204, title: 'Notizen.pdf' });
        // Two pages; the second holds what `secondPage()` returns at the time.
        const serve = (secondPage) => {
            globalThis.humhubStubs.client.get = vi.fn((url) => Promise.resolve(url.includes('page=2')
                ? topLevel(secondPage(), { page: 2, pages: 2, total: 2 + secondPage().length })
                : topLevel(page1(), { pages: 2, total: 2 + secondPage().length })));
        };
        const twoPages = async (secondPage) => {
            serve(secondPage);
            const wrapper = browser(topLevel(page1(), { pages: 2, total: 4 }));
            wrapper.vm.loadMore();
            await flushPromises();
            return wrapper;
        };

        it('keeps the further pages and the details after an edit', async () => {
            const wrapper = await twoPages(() => [brief(), notes()]);
            await wrapper.findAll('.cfiles-row')[2].findAll('.dropdown-item')
                .find((i) => i.text() === 'Details').trigger('click');

            wrapper.vm.onUpdated();
            await flushPromises();

            expect(wrapper.vm.page).toBe(2);
            expect(wrapper.find('.cfiles-details').text()).toContain('Brief.pdf');
        });

        it('keeps the further pages and the selection of the rows still there after a move', async () => {
            let second = [brief(), notes()];
            const wrapper = await twoPages(() => second);
            wrapper.vm.toggleSelect(brief());
            wrapper.vm.toggleSelect(notes());
            globalThis.humhubStubs.client.post = vi.fn(() => {
                second = [notes()];
                return Promise.resolve({ results: [brief()], errors: [] });
            });

            wrapper.vm.moveTo(11, [brief()]);
            await flushPromises();

            expect(wrapper.vm.page).toBe(2);
            expect(wrapper.vm.selection).toEqual(['file:24']);
        });
    });

    describe('upload', () => {
        it('posts the whole batch through the platform client', async () => {
            const wrapper = browser(topLevel());
            const files = [new File(['a'], 'a.txt'), new File(['b'], 'b.txt')];

            wrapper.vm.upload(files);
            await flushPromises();

            const [url, cfg] = globalThis.humhubStubs.client.post.mock.calls[0];
            expect(url).toContain('cfiles/5/files');
            expect(cfg.data).toBeInstanceOf(FormData);
            expect(cfg.data.getAll('files[]')).toHaveLength(2);
            // Without these jQuery serializes the body and the multipart boundary is lost.
            expect(cfg.processData).toBe(false);
            expect(cfg.contentType).toBe(false);
        });

        it('tells the endpoint which level to upload to', async () => {
            const wrapper = browser(insideFolder([]));

            wrapper.vm.upload([new File(['a'], 'a.txt')]);
            await flushPromises();

            expect(globalThis.humhubStubs.client.post.mock.calls[0][1].data.get('parentFolderId')).toBe('9');
        });

        it('sends no parent at the top level, where there is none', async () => {
            const wrapper = browser(topLevel());

            wrapper.vm.upload([new File(['a'], 'a.txt')]);
            await flushPromises();

            expect(globalThis.humhubStubs.client.post.mock.calls[0][1].data.get('parentFolderId')).toBeNull();
        });

        it('uploads nothing when the caller may not write', async () => {
            const wrapper = browser(topLevel(), { canWrite: false });

            wrapper.vm.upload([new File(['a'], 'a.txt')]);
            await flushPromises();

            expect(globalThis.humhubStubs.client.post).not.toHaveBeenCalled();
        });

        it('picks files through the upload button', async () => {
            const wrapper = browser(topLevel());
            const click = vi.spyOn(wrapper.vm.$refs.fileInput, 'click').mockImplementation(() => {});

            await wrapper.find('.cfiles-add-upload').trigger('click');

            expect(click).toHaveBeenCalledTimes(1);
        });

        it('opens the picker for one type when a handler asks for it', () => {
            const wrapper = browser(topLevel());
            const input = wrapper.vm.$refs.fileInput;
            vi.spyOn(input, 'click').mockImplementation(() => {});

            wrapper.vm.pickFiles('image/*');
            expect(input.getAttribute('accept')).toBe('image/*');

            wrapper.vm.pickFiles();
            expect(input.hasAttribute('accept')).toBe(false);
        });

        it('opens the folder dialog through the new folder button', async () => {
            const wrapper = browser(topLevel());

            await wrapper.find('.cfiles-add-folder').trigger('click');

            expect(wrapper.vm.showCreate).toBe(true);
        });

        it('offers no add menu to a reader who may not write', () => {
            expect(browser(topLevel(), { canWrite: false }).find('.cfiles-add-menu').exists()).toBe(false);
        });

        it('shows a placeholder row per file while the batch is on its way', async () => {
            globalThis.humhubStubs.client.post = vi.fn(pending);
            const wrapper = browser(topLevel([]));

            wrapper.vm.upload([new File(['a'], 'a.txt'), new File(['b'], 'b.txt')]);
            await flushPromises();

            const rows = wrapper.findAll('.cfiles-row.is-uploading');
            expect(rows.map((r) => r.find('.cfiles-row-name').text())).toEqual(['a.txt', 'b.txt']);
            expect(rows[0].find('.progress-bar').attributes('aria-valuenow')).toBe('0');
        });

        it('removes the placeholders once the batch is in', async () => {
            let finish;
            globalThis.humhubStubs.client.post = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
            const wrapper = browser(topLevel([]));

            wrapper.vm.upload([new File(['a'], 'a.txt')]);
            await flushPromises();
            finish({ results: [], errors: [] });
            await flushPromises();

            expect(wrapper.findAll('.is-uploading')).toHaveLength(0);
        });

        it('keeps the placeholders with the level they upload into', async () => {
            globalThis.humhubStubs.client.post = vi.fn(pending);
            const wrapper = browser(topLevel([]));

            wrapper.vm.upload([new File(['a'], 'a.txt')]);
            globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve(insideFolder([])));
            wrapper.vm.open(9);
            await flushPromises();
            expect(wrapper.findAll('.is-uploading')).toHaveLength(0);

            globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve(topLevel([])));
            wrapper.vm.open(null);
            await flushPromises();
            expect(wrapper.findAll('.cfiles-row.is-uploading')).toHaveLength(1);
        });

        // Placeholder gone before the new rows are in would flash the level empty.
        it('keeps the placeholders until the reloaded level is in', async () => {
            const reloaded = deferred();
            queuedGets(reloaded);
            const wrapper = browser(topLevel([]));

            wrapper.vm.upload([new File(['a'], 'a.txt')]);
            await flushPromises();
            expect(wrapper.findAll('.cfiles-row.is-uploading')).toHaveLength(1);

            reloaded.resolve(topLevel([fileRow()]));
            await flushPromises();
            expect(wrapper.findAll('.cfiles-row.is-uploading')).toHaveLength(0);
            expect(wrapper.findAll('.cfiles-row')).toHaveLength(1);
        });

        // An upload adds to the level shown, it does not leave it: what the reader set up there
        // stays, and the new file shows among the rows.
        describe('into the level shown', () => {
            const page1 = () => [folderRow(), fileRow()];
            const brief = () => fileRow({ id: 22, contentId: 202, recordId: 1202, title: 'Brief.pdf' });
            const added = () => fileRow({ id: 23, contentId: 203, recordId: 1203, title: 'Neu.pdf' });
            // Two pages; once the upload is in, the new file is on the second.
            const serve = (uploaded) => {
                globalThis.humhubStubs.client.get = vi.fn((url) => {
                    if (url.includes('/conflicts')) {
                        return Promise.resolve({ conflicts: [] });
                    }
                    const total = uploaded ? 4 : 3;
                    return Promise.resolve(url.includes('page=2')
                        ? topLevel(uploaded ? [brief(), added()] : [brief()], { page: 2, pages: 2, total })
                        : topLevel(page1(), { pages: 2, total }));
                });
            };
            const twoPages = async () => {
                serve(false);
                const wrapper = browser(topLevel(page1(), { pages: 2, total: 3 }));
                wrapper.vm.loadMore();
                await flushPromises();
                serve(true);
                return wrapper;
            };
            const names = (wrapper) => wrapper.findAll('.cfiles-row-name').map((name) => name.text());

            it('keeps the further pages loaded and shows the new file among them', async () => {
                const wrapper = await twoPages();

                await wrapper.vm.upload([new File(['n'], 'Neu.pdf')]);
                await flushPromises();

                expect(names(wrapper)).toEqual(['Entwürfe', 'Angebot.pdf', 'Brief.pdf', 'Neu.pdf']);
                expect(wrapper.vm.page).toBe(2);
            });

            it('keeps the selection', async () => {
                const wrapper = await twoPages();
                wrapper.vm.toggleSelect(brief());

                await wrapper.vm.upload([new File(['n'], 'Neu.pdf')]);
                await flushPromises();

                expect(wrapper.vm.selection).toEqual(['file:22']);
            });

            it('keeps the details open', async () => {
                const wrapper = await twoPages();
                await wrapper.findAll('.cfiles-row')[2].findAll('.dropdown-item')
                    .find((i) => i.text() === 'Details').trigger('click');

                await wrapper.vm.upload([new File(['n'], 'Neu.pdf')]);
                await flushPromises();

                expect(wrapper.find('.cfiles-details').text()).toContain('Brief.pdf');
            });

            it('drops the update of a level left in the meantime', async () => {
                const wrapper = await twoPages();
                const updated = deferred();
                globalThis.humhubStubs.client.get = vi.fn((url) => {
                    if (url.includes('/conflicts')) {
                        return Promise.resolve({ conflicts: [] });
                    }
                    return url.includes('parentFolderId=9') ? Promise.resolve(insideFolder([])) : updated.promise;
                });

                await wrapper.vm.upload([new File(['n'], 'Neu.pdf')]);
                await wrapper.vm.open(9);
                updated.resolve(topLevel(page1(), { pages: 2, total: 4 }));
                await flushPromises();

                expect(wrapper.vm.folderId).toBe(9);
                expect(wrapper.vm.items).toEqual([]);
            });
        });

        it('does not reload a level the upload did not go to', async () => {
            const upload = deferred();
            globalThis.humhubStubs.client.post = vi.fn(() => upload.promise);
            const wrapper = browser(topLevel([]));

            wrapper.vm.upload([new File(['a'], 'a.txt')]);
            globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve(insideFolder([])));
            wrapper.vm.open(9);
            await flushPromises();
            upload.resolve({ results: [{ id: 1 }], errors: [] });
            await flushPromises();

            expect(globalThis.humhubStubs.client.get).toHaveBeenCalledTimes(1);
        });

        it('reports an upload into a level that is not open, which shows nothing of it', async () => {
            const reported = statusMessages();
            globalThis.humhubStubs.client.post = vi.fn(() => Promise.resolve({ results: [{ id: 1 }, { id: 2 }], errors: [] }));
            const wrapper = browser(insideFolder([]));

            await wrapper.findAll('li.breadcrumb-item')[1].trigger('drop', fileDrag([new File(['a'], 'a.txt'), new File(['b'], 'b.txt')]));
            await flushPromises();

            expect(reported.at(-1).level).toBe('success');
            expect(reported.at(-1).message).toBe('2 files uploaded to test123');
            // Nothing of it is on this level.
            expect(listingCalls()).toHaveLength(0);

            globalThis.humhub.require('ui.status').setHandler(null);
        });

        // Captured when the upload starts: by the time it is in, another level may be open.
        it('names the folder an upload into the open level went to once it is left', async () => {
            const reported = statusMessages();
            const upload = deferred();
            globalThis.humhubStubs.client.post = vi.fn(() => upload.promise);
            const wrapper = browser(insideFolder([]));

            wrapper.vm.upload([new File(['a'], 'a.txt')]);
            globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve(topLevel([])));
            wrapper.vm.open(null);
            await flushPromises();
            upload.resolve({ results: [{ id: 1 }], errors: [] });
            await flushPromises();

            expect(reported.at(-1).message).toBe('1 file uploaded to sgadgasdg');
            globalThis.humhub.require('ui.status').setHandler(null);
        });

        it('reports nothing for an upload into the open level', async () => {
            const reported = statusMessages();
            const wrapper = browser(topLevel([]));

            wrapper.vm.upload([new File(['a'], 'a.txt')]);
            await flushPromises();

            expect(reported.filter((entry) => entry.level === 'success')).toHaveLength(0);
            globalThis.humhub.require('ui.status').setHandler(null);
        });

        it('reports a per-file rejection rather than logging a transport error', async () => {
            // The bridge queues status messages until a handler is set; the StatusBar island
            // is what sets one in production.
            const reported = [];
            globalThis.humhub.require('ui.status').setHandler((entry) => reported.push(entry));

            globalThis.humhubStubs.client.post = vi.fn(() => Promise.resolve({
                results: [],
                errors: [{ fileName: 'huge.iso', messages: ['File is too big'] }],
            }));
            const wrapper = browser(topLevel());

            wrapper.vm.upload([new File(['a'], 'huge.iso')]);
            await flushPromises();

            expect(globalThis.humhubStubs.logCalls.error).toHaveLength(0);
            expect(reported.at(-1).message).toContain('huge.iso');
            expect(reported.at(-1).message).toContain('File is too big');

            globalThis.humhub.require('ui.status').setHandler(null);
        });
    });

    // Before an upload the browser asks which of its names are taken in the level, and lets
    // the user decide: replace (a new version), keep both (an indexed name) or skip them.
    describe('uploading over names that are taken', () => {
        const taken = (...conflicts) => {
            globalThis.humhubStubs.client.get = vi.fn((url) => Promise.resolve(url.includes('/conflicts') ? { conflicts } : topLevel()));
        };
        const conflictChecks = () => globalThis.humhubStubs.client.get.mock.calls.filter(([url]) => url.includes('/conflicts'));
        const uploads = () => globalThis.humhubStubs.client.post.mock.calls.filter(([url]) => url.includes('/files'));
        const sent = (call, key) => call[1].data.getAll(key);
        const names = (call) => sent(call, 'files[]').map((file) => file.name);
        const files = () => [new File(['a'], 'a.txt'), new File(['b'], 'b.txt')];
        const mine = { name: 'a.txt', type: 'file', id: 21, canReplace: true };
        const answer = (wrapper, choice) => wrapper.findComponent(ConflictDialog).vm.$emit(...(choice === 'cancel' ? ['cancel'] : ['resolve', choice]));

        it('asks the server which names are taken in the level uploaded to', async () => {
            const wrapper = browser(insideFolder([]));

            wrapper.vm.upload(files());
            await flushPromises();

            const url = decodeURIComponent(conflictChecks()[0][0]);
            expect(url).toContain('cfiles/5/conflicts');
            expect(url).toContain('parentFolderId=9');
            expect(url).toContain('names[]=a.txt');
            expect(url).toContain('names[]=b.txt');
        });

        it('uploads at once when no name is taken', async () => {
            const wrapper = browser(topLevel());

            wrapper.vm.upload(files());
            await flushPromises();

            expect(uploads()).toHaveLength(1);
            expect(sent(uploads()[0], 'replace[]')).toEqual([]);
            expect(wrapper.findComponent(ConflictDialog).props('show')).toBe(false);
        });

        it('asks before uploading over a taken name', async () => {
            taken(mine);
            const wrapper = browser(topLevel());

            wrapper.vm.upload(files());
            await flushPromises();

            expect(uploads()).toHaveLength(0);
            expect(wrapper.findComponent(ConflictDialog).props('show')).toBe(true);
            expect(wrapper.findComponent(ConflictDialog).props('conflicts')).toEqual([mine]);
        });

        it('replaces what it may when asked to replace', async () => {
            taken(mine, { name: 'b.txt', type: 'file', id: 22, canReplace: false });
            const wrapper = browser(topLevel());

            wrapper.vm.upload(files());
            await flushPromises();
            answer(wrapper, 'replace');
            await flushPromises();

            expect(names(uploads()[0])).toEqual(['a.txt', 'b.txt']);
            expect(sent(uploads()[0], 'replace[]')).toEqual(['a.txt']);
            expect(wrapper.findComponent(ConflictDialog).props('show')).toBe(false);
        });

        it('uploads everything under free names when asked to keep both', async () => {
            taken(mine);
            const wrapper = browser(topLevel());

            wrapper.vm.upload(files());
            await flushPromises();
            answer(wrapper, 'keep');
            await flushPromises();

            expect(names(uploads()[0])).toEqual(['a.txt', 'b.txt']);
            expect(sent(uploads()[0], 'replace[]')).toEqual([]);
        });

        it('leaves out the taken names when asked to skip them', async () => {
            taken(mine);
            const wrapper = browser(topLevel());

            wrapper.vm.upload(files());
            await flushPromises();
            answer(wrapper, 'skip');
            await flushPromises();

            expect(names(uploads()[0])).toEqual(['b.txt']);
        });

        it('uploads nothing when every name is skipped', async () => {
            taken(mine);
            const wrapper = browser(topLevel());

            wrapper.vm.upload([new File(['a'], 'a.txt')]);
            await flushPromises();
            answer(wrapper, 'skip');
            await flushPromises();

            expect(uploads()).toHaveLength(0);
        });

        it('uploads nothing when the question is dismissed', async () => {
            taken(mine);
            const wrapper = browser(topLevel());

            wrapper.vm.upload(files());
            await flushPromises();
            answer(wrapper, 'cancel');
            await flushPromises();

            expect(uploads()).toHaveLength(0);
            expect(wrapper.findComponent(ConflictDialog).props('show')).toBe(false);
        });
    });

    describe('file handlers', () => {
        // The page's handlers, from the core JS config (`file.handlers`)
        beforeEach(() => {
            globalThis.humhub.config.module('file').handlers = [{ label: 'New document', icon: null, attributes: { 'data-action-click': 'test.create' } }];
        });
        afterEach(() => {
            delete globalThis.humhub.config.module('file').handlers;
        });
        const chooseHandler = (wrapper) => wrapper.find('[data-action-click="test.create"]').trigger('click');
        const created = (...files) => globalThis.humhubStubs.event.trigger('humhub:file:created', [files]);

        it('files what a handler of the add menu created into the level it was chosen on', async () => {
            const wrapper = browser(insideFolder([]));

            await chooseHandler(wrapper);
            created({ guid: 'guid-1' }, { guid: 'guid-2' });
            await flushPromises();

            const [url, cfg] = globalThis.humhubStubs.client.post.mock.calls[0];
            expect(url).toContain('cfiles/5/files');
            expect(cfg.data).toEqual({ guids: ['guid-1', 'guid-2'], parentFolderId: 9 });
        });

        it('sends no parent at the top level', async () => {
            const wrapper = browser(topLevel());

            await chooseHandler(wrapper);
            created({ guid: 'guid-1' });
            await flushPromises();

            expect(globalThis.humhubStubs.client.post.mock.calls[0][1].data).toEqual({ guids: ['guid-1'] });
        });

        it('reloads the level once the file is filed', async () => {
            const wrapper = browser(topLevel());

            await chooseHandler(wrapper);
            created({ guid: 'guid-1' });
            await flushPromises();

            expect(globalThis.humhubStubs.client.get).toHaveBeenCalled();
        });

        it('leaves files alone that no handler of the menu created', async () => {
            browser(topLevel());

            created({ guid: 'guid-1' });
            await flushPromises();

            expect(globalThis.humhubStubs.client.post).not.toHaveBeenCalled();
        });

        it('files a choice only once', async () => {
            const wrapper = browser(topLevel());

            await chooseHandler(wrapper);
            created({ guid: 'guid-1' });
            created({ guid: 'guid-2' });
            await flushPromises();

            expect(globalThis.humhubStubs.client.post).toHaveBeenCalledTimes(1);
        });

        // Another field's handler entry - the comment form's in the details panel - takes what
        // its handler creates. A choice made in the add menu and abandoned must not take it.
        describe('next to other fields with handlers', () => {
            const elsewhere = () => {
                const link = document.createElement('a');
                link.setAttribute('data-action-process', 'file-handler');
                document.body.appendChild(link);
                return link;
            };
            const attached = (listing) => mount(CfilesFileBrowser, { props: browserProps(listing), attachTo: document.body });

            afterEach(() => {
                document.body.replaceChildren();
            });

            it('forgets its choice once a handler of another field is chosen', async () => {
                const other = elsewhere();
                const wrapper = attached(topLevel());

                await chooseHandler(wrapper);
                other.click();
                created({ guid: 'guid-1' });
                await flushPromises();

                expect(globalThis.humhubStubs.client.post).not.toHaveBeenCalled();
            });

            it('keeps a choice of its own menu that carries the platform handler marker', async () => {
                globalThis.humhub.config.module('file').handlers = [{
                    label: 'New document',
                    icon: null,
                    attributes: { 'data-action-click': 'test.create', 'data-action-process': 'file-handler' },
                }];
                const wrapper = attached(topLevel());

                wrapper.find('[data-action-click="test.create"]').element.click();
                created({ guid: 'guid-1' });
                await flushPromises();

                expect(globalThis.humhubStubs.client.post).toHaveBeenCalledTimes(1);
            });
        });

        it('reloads when a handler modified a file', async () => {
            browser(topLevel());

            globalThis.humhubStubs.event.trigger('humhub:file:modified', [[{ guid: 'guid-1' }]]);
            await flushPromises();

            expect(globalThis.humhubStubs.client.get).toHaveBeenCalled();
        });
    });

    describe('display', () => {
        it('takes the display from the embedded payload', () => {
            const list = browser(topLevel());
            expect(list.findAll('.cfiles-row')).toHaveLength(2);
            expect(list.find('.tile-grid').exists()).toBe(false);

            const tiles = browser(topLevel([fileRow()], { view: 'tiles' }));
            expect(tiles.findAll('.tile')).toHaveLength(1);
            expect(tiles.find('.cfiles-row').exists()).toBe(false);
        });

        it('switches to tiles through the view switch', async () => {
            const wrapper = browser(topLevel());
            globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve(topLevel(undefined, { view: 'tiles' })));

            // In the content card, at the end of the path bar - not in the page header.
            expect(wrapper.find('.page-header .view-switch').exists()).toBe(false);
            await wrapper.find('.path-bar .view-switch input[value="tiles"]').setValue(true);
            await flushPromises();

            expect(globalThis.humhubStubs.client.get.mock.calls[0][0]).toContain('pageSize=96');
            expect(wrapper.findAll('.tile')).toHaveLength(2);
            expect(wrapper.find('.cfiles-row').exists()).toBe(false);
            expect(wrapper.find('.view-switch input[value="tiles"]').element.checked).toBe(true);
        });

        // A tile grid asks for a bigger page than a row list; the view itself is not a
        // parameter of the list.
        it('reloads with the page size of the new display when it is switched', async () => {
            const wrapper = browser(topLevel());
            globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve(topLevel([], { view: 'tiles' })));

            wrapper.vm.setView('tiles');
            await flushPromises();

            const url = globalThis.humhubStubs.client.get.mock.calls[0][0];
            expect(url).toContain('pageSize=96');
            expect(url).not.toContain('view=');
            expect(wrapper.vm.view).toBe('tiles');
        });

        it('remembers the display through the preferences endpoint', async () => {
            const wrapper = browser(topLevel());

            wrapper.vm.setView('tiles');
            await flushPromises();

            expect(globalThis.humhubStubs.client.ajax).toHaveBeenCalledTimes(1);
            const [url, cfg] = globalThis.humhubStubs.client.ajax.mock.calls[0];
            expect(url).toContain('cfiles/preferences');
            expect(cfg.method).toBe('PATCH');
            expect(cfg.data).toEqual({ view: 'tiles' });
        });

        // The preference is a convenience: failing to store it only gets logged, the display
        // switches all the same.
        it('switches even when the preference cannot be stored', async () => {
            globalThis.humhubStubs.client.ajax = vi.fn(() => Promise.reject(new Error('offline')));
            globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve(topLevel([], { view: 'list' })));
            const wrapper = browser(topLevel());

            wrapper.vm.setView('tiles');
            await flushPromises();

            expect(globalThis.humhubStubs.logCalls.error).toHaveLength(1);
            // The payload's `view` is the stored one — possibly not yet the new one.
            expect(wrapper.vm.view).toBe('tiles');
        });

        it('asks for the page size of the display on every load', async () => {
            const wrapper = browser(topLevel([folderRow()], { pages: 2 }));
            globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve(topLevel([fileRow()], { page: 2, pages: 2 })));

            wrapper.vm.loadMore();
            await flushPromises();

            const url = globalThis.humhubStubs.client.get.mock.calls[0][0];
            expect(url).toContain('page=2');
            expect(url).toContain('pageSize=50');
        });

        it('does not reload when the display did not change', async () => {
            const wrapper = browser(topLevel());

            wrapper.vm.setView('list');
            await flushPromises();

            expect(globalThis.humhubStubs.client.get).not.toHaveBeenCalled();
        });

        it('keeps the display across folder navigation', async () => {
            const wrapper = browser(topLevel([fileRow()], { view: 'tiles' }));
            globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve(insideFolder([], { view: 'tiles' })));

            wrapper.vm.open(11);
            await flushPromises();

            expect(globalThis.humhubStubs.client.get.mock.calls[0][0]).toContain('pageSize=96');
        });
    });

    describe('select all', () => {
        const menuEntry = (wrapper, label) => wrapper.findAll('.selection-menu .dropdown-item')
            .find((entry) => entry.text() === label);

        it('offers the selection menu only while something is selected', async () => {
            const wrapper = browser(topLevel());

            expect(wrapper.find('.selection-menu').exists()).toBe(false);

            await wrapper.find('.cfiles-row input[type="checkbox"]').trigger('click');

            expect(wrapper.findAll('.selection-menu .dropdown-item').map((e) => e.text()))
                .toEqual(['Select all', 'Move', 'Copy', 'Delete', 'Clear selection']);
        });

        it('offers no Move for the selection of a user who may not manage the files, but Copy', async () => {
            const wrapper = browser(topLevel(undefined, { canManage: false }));

            await wrapper.find('.cfiles-row input[type="checkbox"]').trigger('click');

            expect(wrapper.findAll('.selection-menu .dropdown-item').map((e) => e.text()))
                .toEqual(['Select all', 'Copy', 'Delete', 'Clear selection']);
            expect(wrapper.find('.cfiles-row').attributes('draggable')).toBe('false');
        });

        it('selects every loaded item from the selection menu', async () => {
            const wrapper = browser(topLevel());

            await wrapper.find('.cfiles-row input[type="checkbox"]').trigger('click');
            await menuEntry(wrapper, 'Select all').trigger('click');

            expect(wrapper.vm.selection).toEqual(['folder:11', 'file:21']);
        });

        it('clears the selection from the selection menu', async () => {
            const wrapper = browser(topLevel());

            await wrapper.find('.cfiles-row input[type="checkbox"]').trigger('click');
            await menuEntry(wrapper, 'Clear selection').trigger('click');

            expect(wrapper.vm.selection).toEqual([]);
            expect(wrapper.find('.selection-menu').exists()).toBe(false);
        });

        it('moves and deletes the selection from the selection menu', async () => {
            globalThis.humhubStubs.modal.confirm = vi.fn(() => Promise.resolve(false));
            const wrapper = browser(topLevel());

            await wrapper.findAll('.cfiles-row input[type="checkbox"]')[1].trigger('click');
            await menuEntry(wrapper, 'Move').trigger('click');
            expect(wrapper.vm.showMove).toBe(true);
            expect(wrapper.vm.moveItemsList.map((i) => i.id)).toEqual([21]);

            await menuEntry(wrapper, 'Delete').trigger('click');
            expect(globalThis.humhubStubs.modal.confirm).toHaveBeenCalledTimes(1);
        });

        // Covers what is loaded, not what exists: arming the delete button with rows the
        // reader has never seen is the failure mode worth designing against.
        it('covers only the loaded page, not the whole folder', async () => {
            const wrapper = browser(topLevel([folderRow()], { total: 120, pages: 3 }));

            wrapper.vm.selectAll();
            await wrapper.vm.$nextTick();

            expect(wrapper.vm.selection).toHaveLength(1);
        });

        it('clears the selection with Escape', async () => {
            const wrapper = browser(topLevel());

            await wrapper.find('.cfiles-row input[type="checkbox"]').trigger('click');
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
            await wrapper.vm.$nextTick();

            expect(wrapper.vm.selection).toEqual([]);
        });

        // Another island, the page's search, a modal of the platform: their Escape is theirs.
        it('leaves the selection alone on an Escape outside the browser', async () => {
            const wrapper = browser(topLevel());
            const elsewhere = document.body.appendChild(document.createElement('button'));

            await wrapper.find('.cfiles-row input[type="checkbox"]').trigger('click');
            elsewhere.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

            expect(wrapper.vm.selection).toEqual(['folder:11']);
            elsewhere.remove();
        });

        // A text field takes its own Escape (clearing it, closing its suggestions).
        it('leaves the selection alone on an Escape in a text field of the browser', async () => {
            const wrapper = mount(CfilesFileBrowser, { props: browserProps(topLevel()), attachTo: document.body });

            await wrapper.find('.cfiles-row input[type="checkbox"]').trigger('click');
            const field = wrapper.find('input[type="search"], input[type="text"]');
            expect(field.exists()).toBe(true);
            field.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

            expect(wrapper.vm.selection).toEqual(['folder:11']);
        });

        it('clears the selection on an Escape on one of its rows', async () => {
            const wrapper = mount(CfilesFileBrowser, { props: browserProps(topLevel()), attachTo: document.body });

            const box = wrapper.find('.cfiles-row input[type="checkbox"]');
            await box.trigger('click');
            box.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

            expect(wrapper.vm.selection).toEqual([]);
        });

        // Escape there closes the dialog; the selection the dialog acts on stays.
        it('leaves the selection alone while a dialog takes the Escape', async () => {
            const wrapper = browser(topLevel());

            await wrapper.find('.cfiles-row input[type="checkbox"]').trigger('click');
            wrapper.vm.showMove = true;
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

            expect(wrapper.vm.selection).toEqual(['folder:11']);
        });
    });

    describe('range selection', () => {
        const boxes = (wrapper) => wrapper.findAll('.cfiles-row input[type="checkbox"]');

        it('selects everything between the last box clicked and a Shift-clicked one', async () => {
            const wrapper = browser(topLevel(three()));

            await boxes(wrapper)[0].trigger('click');
            await boxes(wrapper)[2].trigger('click', { shiftKey: true });

            expect(wrapper.vm.selection).toEqual(['folder:11', 'file:21', 'file:22']);
        });

        it('works upwards too, in list order', async () => {
            const wrapper = browser(topLevel(three()));

            await boxes(wrapper)[2].trigger('click');
            await boxes(wrapper)[0].trigger('click', { shiftKey: true });

            expect(wrapper.vm.selection).toEqual(['folder:11', 'file:21', 'file:22']);
        });

        it('selects just the one item on a Shift-click without an earlier click', async () => {
            const wrapper = browser(topLevel(three()));

            await boxes(wrapper)[2].trigger('click', { shiftKey: true });

            expect(wrapper.vm.selection).toEqual(['file:22']);
        });

        it('ranges the same way in the tiles', async () => {
            const wrapper = browser(topLevel(three(), { view: 'tiles' }));
            const checks = wrapper.findAll('.tile-check');

            await checks[0].trigger('click');
            await checks[2].trigger('click', { shiftKey: true });

            expect(wrapper.vm.selection).toEqual(['folder:11', 'file:21', 'file:22']);
        });
    });

    describe('drag and drop', () => {
        it('uploads desktop files dropped on a folder into that folder', async () => {
            const wrapper = browser(topLevel(undefined, { view: 'tiles' }));

            await tile(wrapper, 'folder:11').trigger('dragover', fileDrag());
            await tile(wrapper, 'folder:11').trigger('drop', fileDrag());
            await flushPromises();

            expect(globalThis.humhubStubs.client.post).toHaveBeenCalledTimes(1);
            const [url, cfg] = globalThis.humhubStubs.client.post.mock.calls[0];
            expect(url).toContain('/5/files');
            expect(cfg.data.get('parentFolderId')).toBe('11');
        });

        it('shows the progress on the folder being uploaded into', async () => {
            globalThis.humhubStubs.client.post = vi.fn(pending);
            const wrapper = browser(topLevel(undefined, { view: 'tiles' }));

            await tile(wrapper, 'folder:11').trigger('drop', fileDrag());
            await flushPromises();

            expect(tile(wrapper, 'folder:11').classes()).toContain('is-uploading');
            // Into another folder: no placeholder among this level's tiles.
            expect(wrapper.findAll('.tile')).toHaveLength(2);
        });

        it('reloads after an upload into a folder shown here, and names it', async () => {
            const reported = statusMessages();
            globalThis.humhubStubs.client.post = vi.fn(() => Promise.resolve({ results: [{ id: 1 }], errors: [] }));
            const wrapper = browser(topLevel(undefined, { view: 'tiles' }));

            await tile(wrapper, 'folder:11').trigger('drop', fileDrag());
            await flushPromises();

            // Its item count changed.
            expect(listingCalls()).toHaveLength(1);
            expect(reported.at(-1).message).toBe('1 file uploaded to Entwürfe');
            globalThis.humhub.require('ui.status').setHandler(null);
        });

        it('keeps a folder uploading until the last of its batches is in', async () => {
            const first = deferred();
            const second = deferred();
            const posts = [first, second];
            globalThis.humhubStubs.client.post = vi.fn(() => posts.shift().promise);
            globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve(topLevel(undefined, { view: 'tiles' })));
            const wrapper = browser(topLevel(undefined, { view: 'tiles' }));

            await tile(wrapper, 'folder:11').trigger('drop', fileDrag());
            await tile(wrapper, 'folder:11').trigger('drop', fileDrag());
            first.resolve({ results: [{ id: 1 }], errors: [] });
            await flushPromises();
            expect(tile(wrapper, 'folder:11').classes()).toContain('is-uploading');

            second.resolve({ results: [{ id: 2 }], errors: [] });
            await flushPromises();
            expect(tile(wrapper, 'folder:11').classes()).not.toContain('is-uploading');
        });

        it('says why a dragged move failed and reloads, so nothing looks moved that was not', async () => {
            globalThis.humhubStubs.client.post = vi.fn(() => Promise.resolve({
                results: [],
                errors: [{ type: 'file', id: 21, title: 'Plan.pdf', messages: ['No.'] }],
            }));
            const reported = statusMessages();
            const wrapper = browser(topLevel(undefined, { view: 'tiles' }));

            await tile(wrapper, 'file:21').trigger('dragstart', itemDrag());
            await tile(wrapper, 'folder:11').trigger('drop', itemDrag());
            await flushPromises();

            expect(reported.at(-1).message).toBe('Plan.pdf: No.');
            expect(globalThis.humhubStubs.logCalls.error).toHaveLength(0);
            expect(globalThis.humhubStubs.client.get).toHaveBeenCalledTimes(1);
        });

        it('logs a dragged move that failed without a reason and reloads', async () => {
            globalThis.humhubStubs.client.post = vi.fn(() => Promise.reject({ status: 500 }));
            const wrapper = browser(topLevel(undefined, { view: 'tiles' }));

            await tile(wrapper, 'file:21').trigger('dragstart', itemDrag());
            await tile(wrapper, 'folder:11').trigger('drop', itemDrag());
            await flushPromises();

            expect(globalThis.humhubStubs.logCalls.error).toHaveLength(1);
            expect(globalThis.humhubStubs.client.get).toHaveBeenCalledTimes(1);
        });

        it('uploads files dropped anywhere else in the card into the open folder', async () => {
            globalThis.humhubStubs.client.post = vi.fn(pending);
            const wrapper = browser(insideFolder([fileRow()], { view: 'tiles' }));

            await wrapper.find('.drop-zone').trigger('drop', fileDrag());
            await flushPromises();

            expect(globalThis.humhubStubs.client.post.mock.calls[0][1].data.get('parentFolderId')).toBe('9');
            const placeholder = wrapper.find('.tile.is-uploading');
            expect(placeholder.exists()).toBe(true);
            expect(placeholder.text()).toContain('a.txt');
        });

        it('moves the whole selection when a selected item is dragged onto a folder', async () => {
            globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve(topLevel(three(), { view: 'tiles' })));
            const wrapper = browser(topLevel(three(), { view: 'tiles' }));
            const checks = wrapper.findAll('.tile-check');
            await checks[1].trigger('click');
            await checks[2].trigger('click');

            await tile(wrapper, 'file:21').trigger('dragstart', itemDrag());
            await tile(wrapper, 'folder:11').trigger('dragover', itemDrag());
            expect(tile(wrapper, 'folder:11').classes()).toContain('is-drop-target');
            await tile(wrapper, 'folder:11').trigger('drop', itemDrag());

            // The drop itself ends the drag state: no drag-leave follows a drop (the dragend
            // that does is harmless, `onDragEnd` is idempotent).
            expect(wrapper.vm.dragged).toEqual([]);
            expect(tile(wrapper, 'folder:11').classes()).not.toContain('is-drop-target');

            await flushPromises();
            const [url, cfg] = globalThis.humhubStubs.client.post.mock.calls[0];
            expect(url).toContain('cfiles/items/move');
            expect(cfg.data).toEqual({
                containerId: 5,
                items: [{ type: 'file', id: 21 }, { type: 'file', id: 22 }],
                parentFolderId: 11,
            });
        });

        it('moves only the dragged item when it is not part of the selection', async () => {
            const wrapper = browser(topLevel(three()));
            await wrapper.findAll('.cfiles-row input[type="checkbox"]')[2].trigger('click');

            const rows = wrapper.findAll('.cfiles-row');
            await rows[1].trigger('dragstart', itemDrag());
            await rows[0].trigger('drop', itemDrag());
            await flushPromises();

            expect(globalThis.humhubStubs.client.post.mock.calls[0][1].data.items).toEqual([{ type: 'file', id: 21 }]);
        });

        it('moves items dropped on the root crumb to the top level', async () => {
            const wrapper = browser(insideFolder([fileRow({ parentFolderId: 9 })]));

            await wrapper.find('.cfiles-row').trigger('dragstart', itemDrag());
            const root = wrapper.findAll('li.breadcrumb-item')[0];
            await root.trigger('dragover', itemDrag());
            expect(root.classes()).toContain('is-drop-target');
            await root.trigger('drop', itemDrag());
            await flushPromises();

            const [url, cfg] = globalThis.humhubStubs.client.post.mock.calls[0];
            expect(url).toContain('cfiles/items/move');
            expect(cfg.data.parentFolderId).toBeNull();
            expect(cfg.data.items).toEqual([{ type: 'file', id: 21 }]);
            expect(wrapper.findAll('li.breadcrumb-item')[0].classes()).not.toContain('is-drop-target');
        });

        it('uploads files dropped on an ancestor crumb into that folder', async () => {
            const wrapper = browser(insideFolder([]));

            await wrapper.findAll('li.breadcrumb-item')[1].trigger('drop', fileDrag());
            await flushPromises();

            expect(globalThis.humhubStubs.client.post.mock.calls[0][1].data.get('parentFolderId')).toBe('7');
        });

        it('never offers a folder as a drop target for itself', async () => {
            const wrapper = browser(topLevel(undefined, { view: 'tiles' }));

            await tile(wrapper, 'folder:11').trigger('dragstart', itemDrag());

            expect(wrapper.vm.canDropOnItem(folderRow(), itemDrag())).toBe(false);
            await tile(wrapper, 'folder:11').trigger('drop', itemDrag());
            expect(globalThis.humhubStubs.client.post).not.toHaveBeenCalled();
        });

        it('offers files as drop targets for nothing', async () => {
            const wrapper = browser(topLevel());
            await wrapper.findAll('.cfiles-row')[0].trigger('dragstart', itemDrag());

            expect(wrapper.vm.canDropOnItem(fileRow(), itemDrag())).toBe(false);
            expect(wrapper.vm.canDropOnItem(fileRow(), fileDrag())).toBe(false);
        });

        it('forgets the drag when it ends without a drop', async () => {
            const wrapper = browser(topLevel(undefined, { view: 'tiles' }));

            await tile(wrapper, 'file:21').trigger('dragstart', itemDrag());
            await tile(wrapper, 'folder:11').trigger('dragover', itemDrag());
            await tile(wrapper, 'file:21').trigger('dragend', itemDrag());

            expect(wrapper.vm.dragged).toEqual([]);
            expect(tile(wrapper, 'folder:11').classes()).not.toContain('is-drop-target');
            // A text drag from elsewhere is not a move of what was dragged before.
            expect(wrapper.vm.canDropOnItem(folderRow(), itemDrag())).toBe(false);
        });

        it('takes no drop anywhere from a reader who may not write', async () => {
            const wrapper = browser(topLevel(undefined, { view: 'tiles' }), { canWrite: false });

            expect(wrapper.vm.canDropOnItem(folderRow(), fileDrag())).toBe(false);
            await tile(wrapper, 'folder:11').trigger('drop', fileDrag());
            await wrapper.find('.drop-zone').trigger('drop', fileDrag());
            await flushPromises();
            expect(globalThis.humhubStubs.client.post).not.toHaveBeenCalled();

            await wrapper.find('.drop-zone').trigger('dragenter', fileDrag());
            expect(wrapper.find('.drop-zone-overlay.is-refused').exists()).toBe(true);
        });
    });

    describe('toolbar', () => {
        it('offers the settings only when the page hands a link', () => {
            const withLink = browser(topLevel(), { settingsUrl: '/s/x/cfiles/config-container' });
            expect(withLink.find('.page-header a[href="/s/x/cfiles/config-container"] .ti-settings').exists()).toBe(true);

            expect(browser(topLevel()).find('.page-header .ti-settings').exists()).toBe(false);
        });

        it('offers the network drive only when the page hands its dialog', () => {
            const withLink = browser(topLevel(), { connectUrl: '/oauth/connect?id=cfiles-webdav' });
            const button = withLink.find('.page-header [data-action-click="ui.modal.load"]');
            expect(button.exists()).toBe(true);
            expect(button.attributes('data-action-url')).toBe('/oauth/connect?id=cfiles-webdav');
            expect(button.find('.ti-plug-connected').exists()).toBe(true);

            expect(browser(topLevel()).find('.page-header .ti-plug-connected').exists()).toBe(false);
        });

        it('titles the page', () => {
            expect(browser(topLevel()).find('.page-header-title').text()).toBe('Files');
        });
    });

    describe('sort', () => {
        const choose = async (wrapper, label) => {
            await wrapper.find('.form-search-filter-sort .select-menu-button').trigger('click');
            await wrapper.findAll('[role="option"]').find((o) => o.text() === label).trigger('click');
            await flushPromises();
        };

        it('reloads with the sort key the select chose', async () => {
            const wrapper = browser(topLevel());

            await choose(wrapper, 'Newest first');

            const url = globalThis.humhubStubs.client.get.mock.calls[0][0];
            expect(url).toContain('sort=newest');
            expect(url).not.toContain('order=');
        });

        it('shows the stored sort as the chosen option', () => {
            const wrapper = browser(topLevel(undefined, { sort: 'newest' }));

            expect(wrapper.find('.form-search-filter-sort .select-menu-value').text()).toBe('Newest first');
        });

        it('shows the default order as the select\'s label', () => {
            const wrapper = browser(topLevel(undefined, { sort: 'default' }));

            expect(wrapper.vm.filterValues.sort).toBe('');
            expect(wrapper.find('.form-search-filter-sort .select-menu').classes()).not.toContain('has-selection');
            expect(wrapper.find('.form-search-filter-sort .select-menu-value').text()).toBe('Sort by');
        });

        // Without a sort the server would re-apply the stored one, and clearing the select
        // would do nothing: `default` is the module's order, and forgets the stored one.
        it('asks for the default order explicitly when the select is cleared', async () => {
            const wrapper = browser(topLevel(undefined, { sort: 'newest' }));

            await wrapper.find('.form-search-filter-sort .select-menu-clear').trigger('click');
            await flushPromises();

            const url = globalThis.humhubStubs.client.get.mock.calls[0][0];
            expect(url).toContain('sort=default');
        });

        it('keeps the sort across folder navigation', async () => {
            const wrapper = browser(topLevel(undefined, { sort: 'largest' }));

            wrapper.vm.open(11);
            await flushPromises();

            expect(globalThis.humhubStubs.client.get.mock.calls[0][0]).toContain('sort=largest');
        });

        it('does not ask the server on mount', () => {
            browser(topLevel(undefined, { sort: 'newest' }));

            expect(globalThis.humhubStubs.client.get).not.toHaveBeenCalled();
        });
    });

    // The filters search the open folder and all its subfolders (FolderList's results mode).
    describe('filters and results', () => {
        const bar = (wrapper) => wrapper.findComponent(FilterBar).vm;
        const lastUrl = () => globalThis.humhubStubs.client.get.mock.calls.at(-1)[0];
        const inBrand = (over = {}) => fileRow({
            id: 31, contentId: 301, recordId: 1301, title: 'logo.png', parentFolderId: 8,
            path: [{ id: 7, title: 'Brand' }, { id: 8, title: 'Logos' }],
            ...over,
        });

        it('loads with the filters the bar applies', async () => {
            const wrapper = browser(topLevel());

            bar(wrapper).setFilter('type', 'image');
            await flushPromises();

            expect(lastUrl()).toContain('type=image');
            expect(lastUrl()).not.toContain('q=');

            bar(wrapper).setFilter('q', 'logo');
            await flushPromises();

            expect(lastUrl()).toContain('type=image');
            expect(lastUrl()).toContain('q=logo');
        });

        it('mirrors the filters and the sort into the page URL, next to the folder', async () => {
            window.history.replaceState({}, '', '/s/x/cfiles/browse/index?fid=9');
            const wrapper = browser(insideFolder([]));
            // The server reports the sort it was asked for.
            globalThis.humhubStubs.client.get = vi.fn((url) => Promise.resolve(results(insideFolder([]), {
                sort: new URL(url, 'http://localhost').searchParams.get('sort') || 'default',
            })));

            bar(wrapper).setFilter('modified', '30d');
            bar(wrapper).setFilter('sort', 'newest');
            await flushPromises();

            const params = new URLSearchParams(window.location.search);
            expect(params.get('fid')).toBe('9');
            expect(params.get('modified')).toBe('30d');
            expect(params.get('sort')).toBe('newest');
            expect(params.has('q')).toBe(false);
        });

        // The page was built with the URL's filters (BrowseController): the bar's first look
        // at the URL has nothing to apply.
        it('asks nothing on mount when the page came with the filters of its URL', async () => {
            window.history.replaceState({}, '', '/s/x/cfiles/browse/index?fid=0&q=logo&type=image&sort=newest');

            const wrapper = browser(results(topLevel([inBrand()]), { sort: 'newest' }), {
                initialFilters: { q: 'logo', userId: '', topicId: '', type: 'image', modified: '' },
            });
            await flushPromises();

            expect(globalThis.humhubStubs.client.get).not.toHaveBeenCalled();
            expect(wrapper.find('.form-search-filter-q input').element.value).toBe('logo');
        });

        it('says how many results there are and where they were searched', () => {
            const top = browser(results(topLevel([inBrand(), fileRow()])));
            expect(top.find('.cfiles-results').text()).toBe('2 results in all files');

            const inside = browser(results(insideFolder([inBrand()])));
            expect(inside.find('.cfiles-results').text()).toBe('1 result in this folder and its subfolders');
        });

        it('says nothing about results while it lists a level', () => {
            expect(browser(topLevel()).find('.cfiles-results').exists()).toBe(false);
        });

        it('places each hit and opens its folder, filters and all', async () => {
            window.history.replaceState({}, '', '/s/x/cfiles/browse/index?fid=0&q=logo');
            const wrapper = browser(results(topLevel([inBrand(), fileRow()])), {
                initialFilters: { q: 'logo', userId: '', topicId: '', type: '', modified: '' },
            });
            const locations = wrapper.findAll('.cfiles-location');

            // Only a hit that is not directly in the open folder has a location.
            expect(locations).toHaveLength(1);
            expect(locations[0].text()).toBe('in Brand › Logos');
            expect(locations[0].attributes('href')).toBe('/s/x/cfiles/browse/index?fid=8&q=logo');

            globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve(results(insideFolder([inBrand({ path: [] })]))));
            await locations[0].trigger('click');
            await flushPromises();

            expect(lastUrl()).toContain('parentFolderId=8');
            expect(lastUrl()).toContain('q=logo');
            const params = new URLSearchParams(window.location.search);
            expect(params.get('fid')).toBe('8');
            expect(params.get('q')).toBe('logo');
        });

        it('keeps the filters when a folder hit is opened', async () => {
            window.history.replaceState({}, '', '/s/x/cfiles/browse/index?fid=0&type=image');
            const wrapper = browser(results(topLevel([folderRow()])), {
                initialFilters: { q: '', userId: '', topicId: '', type: 'image', modified: '' },
            });

            await wrapper.find('.cfiles-row .cfiles-row-name a').trigger('click');
            await flushPromises();

            expect(lastUrl()).toContain('parentFolderId=11');
            expect(lastUrl()).toContain('type=image');
            expect(window.location.search).toContain('type=image');
        });

        it('searches the whole container from the root of the path', async () => {
            window.history.replaceState({}, '', '/s/x/cfiles/browse/index?fid=9&q=logo');
            const wrapper = browser(results(insideFolder([])), {
                initialFilters: { q: 'logo', userId: '', topicId: '', type: '', modified: '' },
            });

            await wrapper.find('a.path-bar-root').trigger('click');
            await flushPromises();

            expect(lastUrl()).not.toContain('parentFolderId=');
            expect(lastUrl()).toContain('q=logo');
        });

        it('offers to reset the filters when nothing matches', async () => {
            window.history.replaceState({}, '', '/s/x/cfiles/browse/index?fid=9&q=nothing&sort=newest');
            const wrapper = browser(results(insideFolder([]), { sort: 'newest' }), {
                initialFilters: { q: 'nothing', userId: '', topicId: '', type: '', modified: '' },
            });

            expect(wrapper.find('.cfiles-empty').text()).toContain('No results in this folder and its subfolders.');
            const reset = wrapper.findAll('button').find((b) => b.text() === 'Reset filters');

            await reset.trigger('click');
            await flushPromises();

            // One load, without the filters but with the sort.
            expect(globalThis.humhubStubs.client.get).toHaveBeenCalledTimes(1);
            expect(lastUrl()).not.toContain('q=');
            expect(lastUrl()).toContain('sort=newest');
            expect(window.location.search).not.toContain('q=');
            expect(wrapper.find('.form-search-filter-q input').element.value).toBe('');
        });

        it('says there are no results in all files at the top level', () => {
            const wrapper = browser(results(topLevel([])), { initialFilters: { q: 'nothing', userId: '', topicId: '', type: '', modified: '' } });

            expect(wrapper.find('.cfiles-empty').text()).toContain('No results in all files.');
            expect(wrapper.findAll('button').some((b) => b.text() === 'Reset filters')).toBe(true);
        });

        // Hits lie in subfolders: moving them into the open folder is a real move.
        it('moves hits of subfolders into the open folder', async () => {
            const wrapper = browser(results(insideFolder([inBrand()])));

            wrapper.vm.moveTo(9, [inBrand()]);
            await flushPromises();

            expect(globalThis.humhubStubs.client.post).toHaveBeenCalledTimes(1);
            expect(globalThis.humhubStubs.client.post.mock.calls[0][0]).toContain('items/move');
        });

        it('does not move hits that already are in the target folder', async () => {
            const wrapper = browser(results(insideFolder([inBrand()])));

            wrapper.vm.moveTo(8, [inBrand()]);
            await flushPromises();

            expect(globalThis.humhubStubs.client.post).not.toHaveBeenCalled();
        });

        it('takes the sort of the history entry it goes back to', async () => {
            const wrapper = browser(topLevel());
            // The server reports the sort it was asked for.
            globalThis.humhubStubs.client.get = vi.fn((url) => Promise.resolve(topLevel(undefined, {
                sort: new URL(url, 'http://localhost').searchParams.get('sort') || 'default',
            })));

            window.history.replaceState({}, '', '/s/x/cfiles/browse/index?fid=0&sort=newest');
            window.dispatchEvent(new Event('popstate'));
            await flushPromises();

            expect(lastUrl()).toContain('sort=newest');
            expect(wrapper.vm.sort).toBe('newest');
        });

        // A link without `fid` (`/cfiles/browse?q=…`) is the top level.
        it('goes back to an entry without a folder as the top level', async () => {
            browser(insideFolder([]));

            window.history.replaceState({}, '', '/s/x/cfiles/browse/index?q=logo');
            window.dispatchEvent(new Event('popstate'));
            await flushPromises();

            expect(lastUrl()).not.toContain('parentFolderId=');
            expect(lastUrl()).toContain('q=logo');
        });

        describe('author', () => {
            const person = { id: 3, guid: 'g-3', displayName: 'Sara Tester', url: '/u/3', imageUrl: '/i/3.jpg', contentContainerId: 103, title: null, tags: [] };
            const itemCalls = () => globalThis.humhubStubs.client.get.mock.calls.map(([url]) => url).filter((url) => url.includes('/items'));
            const control = (wrapper) => wrapper.findComponent({ name: 'UserFilterControl' });

            beforeEach(() => {
                // The items endpoint, and the user search the control resolves an id with.
                globalThis.humhubStubs.client.get = vi.fn((url) => Promise.resolve(url.includes('/items')
                    ? topLevel()
                    : { results: [person], total: 1 }));
            });

            it('renders the person control for the author', () => {
                const wrapper = browser(topLevel());

                expect(control(wrapper).exists()).toBe(true);
                expect(wrapper.find('.form-search-filter-userId input[role="combobox"]').exists()).toBe(true);
            });

            it('reloads with the author chosen and mirrors it into the page URL', async () => {
                const wrapper = browser(topLevel());

                control(wrapper).vm.$emit('update:modelValue', '3');
                await flushPromises();

                expect(itemCalls()).toHaveLength(1);
                expect(itemCalls()[0]).toContain('userId=3');
                expect(new URLSearchParams(window.location.search).get('userId')).toBe('3');
            });

            it('takes the author of the history entry it goes back to', async () => {
                const wrapper = browser(topLevel());

                window.history.replaceState({}, '', '/s/x/cfiles/browse/index?fid=0&userId=3');
                window.dispatchEvent(new Event('popstate'));
                await flushPromises();

                expect(itemCalls().at(-1)).toContain('userId=3');
                expect(wrapper.vm.filterValues.userId).toBe('3');
            });

            it('is cleared by the reset of an empty result list', async () => {
                window.history.replaceState({}, '', '/s/x/cfiles/browse/index?fid=0&userId=3');
                const wrapper = browser(results(topLevel([])), { initialFilters: { q: '', userId: '3', topicId: '', type: '', modified: '' } });
                await flushPromises();
                expect(itemCalls()).toHaveLength(0);

                await wrapper.findAll('button').find((b) => b.text() === 'Reset filters').trigger('click');
                await flushPromises();

                expect(itemCalls()).toHaveLength(1);
                expect(itemCalls()[0]).not.toContain('userId=');
                expect(window.location.search).not.toContain('userId=');
            });

            // A guest has no Author filter: the page dropped the link's author.
            it('drops an author the page did not apply from the URL', async () => {
                window.history.replaceState({}, '', '/s/x/cfiles/browse/index?fid=0&userId=3');

                browser(topLevel());
                await flushPromises();

                expect(itemCalls()).toHaveLength(0);
                expect(window.location.search).not.toContain('userId=');
            });
        });

        // The container's topics and the global ones (FolderList::topicFilter()).
        describe('topic', () => {
            const budget = { id: 4, name: 'Budget', color: '#ff0000', container: { id: 5, guid: 's-x', name: 'X' } };
            const brand = { id: 6, name: 'Brand', color: null, container: null };
            const itemCalls = () => globalThis.humhubStubs.client.get.mock.calls.map(([url]) => url).filter((url) => url.includes('/items'));
            const control = (wrapper) => wrapper.findComponent({ name: 'TopicFilterControl' });

            beforeEach(() => {
                // The items endpoint, and the topic picker the control searches and resolves with.
                globalThis.humhubStubs.client.get = vi.fn((url) => Promise.resolve(url.includes('/items')
                    ? topLevel()
                    : { results: [budget, brand], total: 2 }));
            });

            it('renders the topic control, searching the topics of the container', () => {
                const wrapper = browser(topLevel());

                expect(control(wrapper).exists()).toBe(true);
                expect(control(wrapper).props('filter').props.containerId).toBe(5);
            });

            it('reloads with the topics chosen and mirrors them into the page URL', async () => {
                const wrapper = browser(topLevel());

                control(wrapper).vm.$emit('update:modelValue', ['4', '6']);
                await flushPromises();

                expect(itemCalls()).toHaveLength(1);
                expect(new URL(itemCalls()[0], 'http://localhost').searchParams.get('topicId')).toBe('4,6');
                expect(new URLSearchParams(window.location.search).get('topicId')).toBe('4,6');
            });

            it('takes the topics the page was built with, as a list', async () => {
                window.history.replaceState({}, '', '/s/x/cfiles/browse/index?fid=0&topicId=4');
                const wrapper = browser(results(topLevel([])), { initialFilters: { q: '', userId: '', topicId: '4', type: '', modified: '' } });
                await flushPromises();

                expect(itemCalls()).toHaveLength(0);
                expect(wrapper.vm.filterValues.topicId).toEqual(['4']);
            });
        });

        // The page URL is put in line with what the first page was built with, before the bar
        // reads it: nothing to apply, nothing refused, no stored sort forgotten.
        describe('the page URL on mount', () => {
            it('takes the value the list used for a padded search', async () => {
                window.history.replaceState({}, '', '/s/x/cfiles/browse/index?fid=0&q=%20logo%20');

                browser(results(topLevel([inBrand()])), { initialFilters: { q: 'logo', userId: '', topicId: '', type: '', modified: '' } });
                await flushPromises();

                expect(globalThis.humhubStubs.client.get).not.toHaveBeenCalled();
                expect(new URLSearchParams(window.location.search).get('q')).toBe('logo');
                expect(new URLSearchParams(window.location.search).get('fid')).toBe('0');
            });

            it('drops a search the list refused', async () => {
                window.history.replaceState({}, '', '/s/x/cfiles/browse/index?q=' + 'x'.repeat(300));

                browser(topLevel());
                await flushPromises();

                expect(globalThis.humhubStubs.client.get).not.toHaveBeenCalled();
                expect(window.location.search).not.toContain('q=');
            });

            it('drops a sort the list refused without forgetting the stored one', async () => {
                window.history.replaceState({}, '', '/s/x/cfiles/browse/index?fid=0&sort=bogus');

                const wrapper = browser(topLevel(undefined, { sort: 'newest' }));
                await flushPromises();

                expect(globalThis.humhubStubs.client.get).not.toHaveBeenCalled();
                expect(window.location.search).not.toContain('sort=');
                expect(wrapper.vm.sort).toBe('newest');
            });

            it('keeps a sort the list used', async () => {
                window.history.replaceState({}, '', '/s/x/cfiles/browse/index?fid=0&sort=oldest');

                browser(topLevel(undefined, { sort: 'oldest' }));
                await flushPromises();

                expect(globalThis.humhubStubs.client.get).not.toHaveBeenCalled();
                expect(window.location.search).toContain('sort=oldest');
            });
        });

        it('shows the folder-is-empty state for an empty level', () => {
            const wrapper = browser(topLevel([]));

            expect(wrapper.find('.cfiles-empty').text()).toContain('This folder is empty.');
            expect(wrapper.findAll('button').some((b) => b.text() === 'Reset filters')).toBe(false);
        });

        it('takes the filters of the history entry it goes back to', async () => {
            const wrapper = browser(insideFolder([]));

            window.history.replaceState({}, '', '/s/x/cfiles/browse/index?fid=0&q=logo');
            window.dispatchEvent(new Event('popstate'));
            await flushPromises();

            expect(lastUrl()).not.toContain('parentFolderId=');
            expect(lastUrl()).toContain('q=logo');
            expect(wrapper.vm.filterValues.q).toBe('logo');
        });

        it('drops a further page of the results before the filters changed', async () => {
            const more = deferred();
            const reload = deferred();
            queuedGets(more, reload);
            const wrapper = browser(topLevel(undefined, { pages: 2 }));

            wrapper.vm.loadMore();
            bar(wrapper).setFilter('type', 'image');
            reload.resolve(results(topLevel([inBrand()])));
            await flushPromises();
            more.resolve(topLevel([fileRow({ id: 99 })], { page: 2, pages: 2 }));
            await flushPromises();

            expect(wrapper.vm.items.map((i) => i.id)).toEqual([31]);
        });
    });

    describe('row context menu', () => {
        // Scoped to the row: the toolbar has a dropdown of its own.
        const rowMenu = (wrapper) => wrapper.findAll('.cfiles-row-controls .dropdown-item')
            .map((i) => i.text());

        const openMenu = async (wrapper, index = 0) => {
            wrapper.findAll('.cfiles-row a[data-bs-toggle="dropdown"]')[index].element
                .dispatchEvent(new Event('show.bs.dropdown'));
            await flushPromises();
        };

        beforeEach(() => {
            globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve({
                entries: [],
                capabilities: { canEdit: true, canDelete: true, canMove: true },
            }));
        });

        // Copy asks for no permission on the item, only for adding to the level.
        it('offers Details, Open for a folder or Download for a file, and Copy before anything is loaded', () => {
            const wrapper = browser(topLevel([folderRow(), fileRow()]));
            const labels = wrapper.findAll('.cfiles-row').map(
                (r) => r.findAll('.dropdown-item').map((i) => i.text()),
            );

            expect(labels).toEqual([['Details', 'Open', 'Copy'], ['Details', 'Download', 'Copy']]);
        });

        it('adds the editing actions once the permissions are in', async () => {
            const wrapper = browser(topLevel([fileRow()]));
            await openMenu(wrapper);

            expect(rowMenu(wrapper)).toEqual(['Details', 'Download', 'Edit', 'Move', 'Copy', 'Delete']);
        });

        // A copy is new content of the caller: reading the item and adding to the level is all
        // it takes.
        it('leaves out what the caller may not do, and offers Copy to whoever may add files', async () => {
            globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve({
                entries: [],
                capabilities: { canEdit: false, canDelete: false },
            }));
            const wrapper = browser(topLevel([fileRow()]));
            await openMenu(wrapper);

            expect(rowMenu(wrapper)).toEqual(['Details', 'Download', 'Copy']);
        });

        it('offers no Copy to a user who may not add files', async () => {
            const wrapper = browser(topLevel([fileRow()]), { canWrite: false });
            await openMenu(wrapper);

            expect(rowMenu(wrapper)).not.toContain('Copy');
        });

        // Moving needs the right to manage the files (the server's rule), editing one's own
        // file does not.
        it('offers no Move to a user who may not manage the files', async () => {
            const wrapper = browser(topLevel([fileRow()], { canManage: false }));
            await openMenu(wrapper);

            expect(rowMenu(wrapper)).toEqual(['Details', 'Download', 'Edit', 'Copy', 'Delete']);
        });

        it('appends what the server contributed', async () => {
            globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve({
                entries: [{ id: 'topics', label: 'Topics', icon: 'tags', sortOrder: 370 }],
                capabilities: { canEdit: true, canDelete: true },
            }));
            const wrapper = browser(topLevel([fileRow()]));
            await openMenu(wrapper);

            expect(rowMenu(wrapper)).toContain('Topics');
        });

        it('downloads through the cache-busting URL rather than the file URL', () => {
            const wrapper = browser(topLevel([fileRow()]));

            expect(wrapper.findAll('.cfiles-row-controls .dropdown-item')[1].attributes('href'))
                .toBe('/s/x/cfiles/download/f-21');
        });
    });

    describe('details panel', () => {
        const detailsEntry = (wrapper) => wrapper.findAll('.cfiles-row-controls .dropdown-item')
            .find((i) => i.text() === 'Details');

        it('opens for the item from its menu and mirrors it into the URL', async () => {
            const wrapper = browser(topLevel([folderRow(), fileRow()]));
            expect(wrapper.find('.cfiles-details').exists()).toBe(false);

            await wrapper.findAll('.cfiles-row')[1].findAll('.dropdown-item')
                .find((i) => i.text() === 'Details').trigger('click');

            expect(wrapper.find('.cfiles-details').text()).toContain('Angebot.pdf');
            expect(wrapper.find('.cfiles-details a.btn-primary').attributes('href')).toBe('/s/x/cfiles/download/f-21');
            expect(new URLSearchParams(window.location.search).get('details')).toBe('file:21');
        });

        it('counts the downloads only where the page asks for it', () => {
            window.history.replaceState({}, '', '/s/x/cfiles/browse/index?details=file:21');

            expect(browser(topLevel([fileRow({ downloadCount: 7 })])).find('.cfiles-details').text()).not.toContain('Downloads');
            expect(browser(topLevel([fileRow({ downloadCount: 7 })]), { showDownloadCount: true }).find('.cfiles-details').text()).toContain('Downloads');
        });

        it('opens on mount for the item the URL names', () => {
            window.history.replaceState({}, '', '/s/x/cfiles/browse/index?details=folder:11');
            const wrapper = browser(topLevel([folderRow(), fileRow()]));

            expect(wrapper.find('.cfiles-details').exists()).toBe(true);
            expect(wrapper.find('.cfiles-details a.btn-primary').exists()).toBe(false);
        });

        it('closes and drops the URL parameter', async () => {
            const wrapper = browser(topLevel([fileRow()]));
            await detailsEntry(wrapper).trigger('click');
            await wrapper.find('.cfiles-details button[aria-label="Close details"]').trigger('click');

            expect(wrapper.find('.cfiles-details').exists()).toBe(false);
            expect(new URLSearchParams(window.location.search).has('details')).toBe(false);
        });

        it('shows nothing for an item that is not on the page', () => {
            window.history.replaceState({}, '', '/s/x/cfiles/browse/index?details=file:999');
            const wrapper = browser(topLevel([fileRow()]));

            expect(wrapper.find('.cfiles-details').exists()).toBe(false);
        });

        // The details are of an item of the level shown: another level opened, they close —
        // and do not come back when the path bar leads back to the item's level.
        it('closes when another level is opened, and stays closed on the way back', async () => {
            const wrapper = browser(topLevel([folderRow(), fileRow()]));
            await wrapper.findAll('.cfiles-row')[1].findAll('.dropdown-item')
                .find((i) => i.text() === 'Details').trigger('click');

            globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve(insideFolder([])));
            await wrapper.vm.open(9);
            globalThis.humhubStubs.client.get = vi.fn(() => Promise.resolve(topLevel([folderRow(), fileRow()])));
            await wrapper.vm.open(null);
            await flushPromises();

            expect(wrapper.find('.cfiles-details').exists()).toBe(false);
            expect(new URLSearchParams(window.location.search).has('details')).toBe(false);
        });

        it('closes when its item is deleted', async () => {
            globalThis.humhubStubs.modal.confirm = vi.fn(() => Promise.resolve(true));
            globalThis.humhubStubs.client.post = vi.fn(() => Promise.resolve({ results: [{ type: 'file', id: 21 }], errors: [] }));
            const wrapper = browser(topLevel([fileRow()]));
            await detailsEntry(wrapper).trigger('click');

            wrapper.vm.confirmDelete([fileRow()]);
            await flushPromises();

            expect(wrapper.vm.detailsKey).toBeNull();
            expect(new URLSearchParams(window.location.search).has('details')).toBe(false);
        });
    });

    describe('write permission', () => {
        it('offers no selection checkboxes when the caller may not write', () => {
            const wrapper = browser(topLevel(), { canWrite: false });

            expect(wrapper.findAll('input[type="checkbox"]')).toHaveLength(0);
        });
    });
});
