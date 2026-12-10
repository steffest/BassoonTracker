// Cache PCM only. Sources, envelopes and other per-note nodes remain independent.
// Weak context keys let completed offline renders and their buffers be collected.
const sampleBuffers = new WeakMap();

// Call after modifying sample.data in place, before notifying UI/preview listeners.
// Replacing the data array or changing its length is also detected on cache lookup.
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
