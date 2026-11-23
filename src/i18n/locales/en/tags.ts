import type { Messages } from '../../index';

/** Tags: set on pages, Tags panel. */
export const tags: Messages['tags'] = {
  title: 'Tags',
  ofPage: 'Page tags',
  addShort: 'Tag',
  add: 'Add a tag',
  placeholder: 'New tag…',
  remove: 'Remove the “{tag}” tag',
  showPages: 'Pages tagged “{tag}”',
  panel: {
    title: 'Tags',
    empty: 'No tags yet. Add one to a page: the “Tag” button below the title or the page’s ⋯ menu.',
    filter: 'Filter tags',
    hint: 'Pick a tag to see its pages; {mod} + click adds another one (pages that have them all).',
    pagesOf: 'Pages: {tags}',
    noPages: 'No page in this space has all these tags.',
    rename: 'Rename',
    renameTitle: 'Rename the “{tag}” tag',
    newName: 'New name',
    merge: 'Merge',
    mergeHint: '“{tag}” already exists: both tags will be merged.',
    renamed: 'Tag renamed on {pages}',
    delete: 'Delete the tag',
    deleteTitle: 'Delete the “{tag}” tag?',
    deleteMessage: 'It is removed from {pages}. The pages themselves stay.',
  },
};
