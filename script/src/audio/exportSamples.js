import {encodeRIFFsample} from "./riffWave.js";
import {saveFile} from "../filesystem.js";
import {TRACKERMODE} from "../enum.js";
import zip from "../lib/zip.js";

function safeName(name, fallback){
    return String(name || "").replace(/[\x00-\x1f\x7f/\\:*?"<>|]/g, "_")
        .trim().replace(/[. ]+$/g, "").slice(0, 100) || fallback;
}

// Export the current sample buffers without resampling or changing playback state.
export async function exportSamples(tracker){
    const entries = [];
    const defaultRate = tracker.getTrackerMode() === TRACKERMODE.FASTTRACKER ? 16726 : 16574;
    const song = tracker.getSong();
    tracker.getInstruments().forEach((instrument, instrumentIndex) => {
        if (!instrument || !instrumentIndex) return;
        instrument.samples.forEach((sample, sampleIndex) => {
            if (!sample || !sample.length || !sample.data.length) return;
            const knownRate = sample.originalSampleRate || sample.c2spd;
            const rate = Number.isFinite(knownRate) && knownRate > 0 ? Math.round(knownRate) : defaultRate;
            const prefix = String(instrumentIndex).padStart(3, "0") + "-" + String(sampleIndex + 1).padStart(2, "0");
            const name = prefix + "-" + safeName(sample.name || instrument.name, "sample") + ".wav";
            const wave = encodeRIFFsample(sample.data.slice(0, sample.length), sample.bits === 16 ? 16 : 8, rate);
            entries.push({name, buffer: wave.buffer});
        });
    });
    if (!entries.length) throw new Error("There are no samples to export.");

    // Stored ZIP entries need no compression scripts or workers. Restore the
    // library setting afterwards so existing module loading keeps its preference.
    const useWebWorkers = zip.useWebWorkers;
    zip.useWebWorkers = false;
    let blob;
    try {
        blob = await new Promise((resolve, reject) => {
            zip.createWriter(new zip.BlobWriter("application/zip"), writer => {
                let index = 0;
                function addNext(){
                    if (index === entries.length) return writer.close(resolve);
                    const entry = entries[index++];
                    writer.add(entry.name, new zip.ArrayBufferReader(entry.buffer), addNext);
                }
                addNext();
            }, reject, true);
        });
    } finally {
        zip.useWebWorkers = useWebWorkers;
    }
    saveFile(blob, safeName(song && song.title, "samples") + "-samples.zip");
    return blob;
}
