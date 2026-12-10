export function readAIFFsample(file, sample, next) {
	var buf = new Uint8Array(file.buffer);

	var formType = String.fromCharCode(buf[8], buf[9], buf[10], buf[11]);
	var isAIFC = (formType === "AIFC");

	var numChannels = 1;
	var sampleSize = 8;
	var soundDataPos = -1;
	var soundDataSize = 0;
	var compressionType = "NONE";

	var pos = 12;
	while (pos + 8 <= buf.length) {
		var chunkId = String.fromCharCode(buf[pos], buf[pos+1], buf[pos+2], buf[pos+3]);
		var chunkSize = ((buf[pos+4]<<24) | (buf[pos+5]<<16) | (buf[pos+6]<<8) | buf[pos+7]) >>> 0;
		pos += 8;

		if (chunkId === "COMM") {
			numChannels = (buf[pos]<<8) | buf[pos+1];
			sampleSize = (buf[pos+6]<<8) | buf[pos+7];
			if (isAIFC && chunkSize >= 22) {
				compressionType = String.fromCharCode(buf[pos+18], buf[pos+19], buf[pos+20], buf[pos+21]);
			}
		} else if (chunkId === "SSND") {
			var ssndOffset = ((buf[pos]<<24) | (buf[pos+1]<<16) | (buf[pos+2]<<8) | buf[pos+3]) >>> 0;
			soundDataPos = pos + 8 + ssndOffset;
			soundDataSize = chunkSize - 8 - ssndOffset;
		}

		pos += chunkSize;
		if (chunkSize & 1) pos++;
	}

	if (soundDataPos < 0) {
		console.error("AIFF: no SSND chunk found");
		if (next) next();
		return;
	}

	var bytesPerSample = Math.ceil(sampleSize / 8);
	var numSamples = Math.floor(soundDataSize / (bytesPerSample * numChannels));
	var littleEndian = (compressionType === "sowt");
	var data = new Array(numSamples);

	for (var i = 0; i < numSamples; i++) {
		var idx = soundDataPos + i * bytesPerSample * numChannels;
		var val;

		if (sampleSize === 8) {
			val = buf[idx];
			if (val > 127) val -= 256;
			data[i] = val / 128.0;
		} else if (sampleSize === 16) {
			if (littleEndian) {
				val = (buf[idx+1]<<8) | buf[idx];
			} else {
				val = (buf[idx]<<8) | buf[idx+1];
			}
			if (val >= 32768) val -= 65536;
			data[i] = val / 32768.0;
		} else if (sampleSize === 24) {
			if (littleEndian) {
				val = buf[idx] | (buf[idx+1]<<8) | (buf[idx+2]<<16);
			} else {
				val = (buf[idx]<<16) | (buf[idx+1]<<8) | buf[idx+2];
			}
			if (val >= 0x800000) val -= 0x1000000;
			data[i] = val / 8388608.0;
		} else if (sampleSize === 32) {
			if (littleEndian) {
				val = buf[idx] | (buf[idx+1]<<8) | (buf[idx+2]<<16) | (buf[idx+3]<<24);
			} else {
				val = (buf[idx]<<24) | (buf[idx+1]<<16) | (buf[idx+2]<<8) | buf[idx+3];
			}
			data[i] = val / 2147483648.0;
		} else {
			data[i] = 0;
		}
	}

	sample.data = data;
	sample.length = numSamples;
	if (next) next();
}
