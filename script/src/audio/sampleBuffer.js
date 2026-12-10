// Attempt to some performance optimization.
// PCM data cache.

const sampleBuffers = new WeakMap();


export function markSampleDataChanged(sample) {
    sample.dataRevision = (sample.dataRevision || 0) + 1;
    sampleBuffers.delete(sample);
}

export function getSampleBuffer(context, sample) {
    const data = sample.data;
    const length = data.length;
    const revision = sample.dataRevision || 0;
    let contexts = sampleBuffers.get(sample);
    const cached = contexts && contexts.get(context);

    if (cached && cached.data === data && cached.length === length &&
        cached.revision === revision && cached.rate === context.sampleRate) {
        return cached.buffer;
    }

    // Empty samples still need a silent frame to cut off the previous note.
    const buffer = context.createBuffer(1, Math.max(1, length), context.sampleRate);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) channel[i] = data[i];

    if (!contexts) {
        contexts = new WeakMap();
        sampleBuffers.set(sample, contexts);
    }
    contexts.set(context, {data, length, revision, rate: context.sampleRate, buffer});
    return buffer;
}
