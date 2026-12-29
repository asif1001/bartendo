import { describe, expect, it } from 'vitest';
import { mergeCloudRecords, withDefaultPhotos } from './photoSync';

interface Item {
  id: string;
  name?: string;
  image?: string | null;
}

const LOCAL_PHOTO = 'data:image/jpeg;base64,AAAA';

describe('mergeCloudRecords', () => {
  it('keeps a photo that was never uploaded when the cloud copy has none', () => {
    const merged = mergeCloudRecords<Item>(
      [{ id: 'a', name: 'cloud', image: null }],
      [{ id: 'a', name: 'local', image: LOCAL_PHOTO }],
    );
    expect(merged).toEqual([{ id: 'a', name: 'cloud', image: LOCAL_PHOTO }]);
  });

  it('prefers the uploaded cloud photo', () => {
    const cloud: Item[] = [{ id: 'a', image: 'https://example.com/a.jpg' }];
    expect(mergeCloudRecords(cloud, [{ id: 'a', image: LOCAL_PHOTO }])).toEqual(cloud);
  });

  it('does not bring back an uploaded photo that was removed in the cloud', () => {
    const cloud: Item[] = [{ id: 'a', image: null }];
    expect(mergeCloudRecords(cloud, [{ id: 'a', image: 'https://example.com/a.jpg' }])).toEqual(cloud);
  });

  it('keeps items that exist only on this device', () => {
    const merged = mergeCloudRecords<Item>([{ id: 'a' }], [{ id: 'b', image: LOCAL_PHOTO }]);
    expect(merged.map((r) => r.id)).toEqual(['a', 'b']);
  });
});

describe('withDefaultPhotos', () => {
  const defaults: Item[] = [{ id: 'mojito', image: 'drinks/mojito.jpg' }];

  it('falls back to the default photo and leaves other items alone', () => {
    expect(
      withDefaultPhotos<Item>(
        [
          { id: 'mojito', image: null },
          { id: 'mine', image: null },
        ],
        defaults,
      ),
    ).toEqual([
      { id: 'mojito', image: 'drinks/mojito.jpg' },
      { id: 'mine', image: null },
    ]);
  });

  it('keeps the personal photo when there is one', () => {
    const personal: Item[] = [{ id: 'mojito', image: LOCAL_PHOTO }];
    expect(withDefaultPhotos(personal, defaults)).toEqual(personal);
  });
});
