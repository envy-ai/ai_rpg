const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');

const api = require('../api.js');

const rootDir = path.join(__dirname, '..');
const apiSource = fs.readFileSync(path.join(rootDir, 'api.js'), 'utf8');
const imageDocs = fs.readFileSync(path.join(rootDir, 'docs', 'api', 'images.md'), 'utf8');

function assertIncludes(source, expected) {
    assert.ok(source.includes(expected), `Expected source to include: ${expected}`);
}

function dataUrl(mimeType, bytes) {
    return `data:${mimeType};base64,${Buffer.from(bytes).toString('base64')}`;
}

test('entity image upload helper preserves supported image MIME extensions', () => {
    assert.equal(typeof api.parseUploadedEntityImageDataUrl, 'function');

    const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const jpeg = api.parseUploadedEntityImageDataUrl(dataUrl('image/jpeg', jpegBytes));
    assert.equal(jpeg.mimeType, 'image/jpeg');
    assert.equal(jpeg.extension, 'jpg');
    assert.deepEqual(jpeg.buffer, jpegBytes);

    const webpBytes = Buffer.from('RIFF\x04\x00\x00\x00WEBPVP8 ', 'binary');
    const webp = api.parseUploadedEntityImageDataUrl(dataUrl('image/webp', webpBytes));
    assert.equal(webp.mimeType, 'image/webp');
    assert.equal(webp.extension, 'webp');
    assert.deepEqual(webp.buffer, webpBytes);
});

test('entity image upload helper rejects unsupported image MIME types', () => {
    assert.equal(typeof api.parseUploadedEntityImageDataUrl, 'function');
    assert.throws(
        () => api.parseUploadedEntityImageDataUrl('data:image/svg+xml;base64,PHN2Zy8+'),
        /Unsupported image type/
    );
    assert.throws(
        () => api.parseUploadedEntityImageDataUrl(dataUrl('image/png', Buffer.from('not-png'))),
        /do not match the declared image type/
    );
    assert.throws(
        () => api.parseUploadedEntityImageDataUrl('data:image/gif;base64,abc'),
        /not valid base64/
    );
});

test('generic entity image upload API assigns images to supported entity types', () => {
    assertIncludes(apiSource, "app.post('/api/images/upload'");
    assertIncludes(apiSource, 'saveUploadedEntityImage({');
    assertIncludes(apiSource, "case 'location':");
    assertIncludes(apiSource, 'clearLocationImageVariants(entity);');
    assertIncludes(apiSource, "case 'thing':");
    assertIncludes(apiSource, "case 'npc':");
    assertIncludes(apiSource, "case 'player':");
    assertIncludes(apiSource, 'entity.imageId = savedImage.imageId;');
    assertIncludes(apiSource, 'image: savedImage.metadata');
});

test('image API docs describe entity image upload replacement', () => {
    assertIncludes(imageDocs, '## POST /api/images/upload');
    assertIncludes(imageDocs, "entityType: 'location'|'thing'|'item'|'scenery'|'npc'|'player'");
    assertIncludes(imageDocs, 'Supported upload MIME types are PNG, JPEG, WebP, and GIF');
});

test('family image upload preflights before saving and rejects stale family changes', async () => {
    const start = apiSource.indexOf("        app.post('/api/images/upload'");
    const end = apiSource.indexOf('        const GENERATED_IMAGE_FILE_EXTENSIONS', start);
    assert.ok(start >= 0 && end > start);
    const item = { id: 'fixture', thingType: 'item', rarity: 'uncommon', metadata: { itemFamilyId: 'family_1' }, toJSON() { return { id: this.id }; } };
    let family = { id: 'family_1', rarity: 'uncommon', imageByRarity: { uncommon: 'image_old' }, revision: 1 };
    let preflightError = null, saves = 0, assignments = [];
    let onSave = () => {};
    let handler;
    const context = {
        app: { post(_route, fn) { handler = fn; } },
        resolveEntityImageUploadTarget: () => ({ entityType: 'thing', entity: item, responseKey: 'thing' }),
        assertPlacedThingImageTarget: () => { if (preflightError) throw new Error(preflightError); },
        getCanonicalFamilyForThing: () => family,
        ItemCatalogue: { familyFingerprint: entry => String(entry.revision) },
        saveUploadedEntityImage: async () => { saves++; onSave(); return { imageId: 'image_new', metadata: {} }; },
        assignThingFamilyImage: (...args) => assignments.push(args),
        pendingLocationImages: null
    };
    vm.createContext(context); vm.runInContext(apiSource.slice(start, end), context);
    const invoke = async () => {
        const result = { status: 200 };
        await handler({ body: { entityType: 'thing', entityId: 'fixture', imageDataUrl: 'fixture' } },
            { status(code) { result.status = code; return this; }, json(data) { result.body = data; return this; } });
        return result;
    };
    preflightError = 'Item is not placed';
    assert.equal((await invoke()).status, 400); assert.equal(saves, 0);
    preflightError = null;
    onSave = () => { family = { ...family, revision: 2 }; };
    const stale = await invoke();
    assert.equal(stale.status, 400); assert.match(stale.body.error, /family changed/i); assert.equal(assignments.length, 0);
    onSave = () => {};
    const success = await invoke();
    assert.equal(success.status, 200);
    assert.equal(assignments.length, 1);
    assert.equal(assignments[0][0], item); assert.equal(assignments[0][1], 'image_new');
    assert.equal(assignments[0][2].expectedImageId, 'image_old');
});
