import {markSampleDataChanged} from "../../src/audio/sampleBuffer.js";
import Panel from "../../src/ui/components/panel.js";
import UIElement from "../../src/ui/components/element.js";
import StateManager from "../../src/ui/stateManager.js";
import EventBus from "../../src/eventBus.js";
import {EVENT, SELECTION} from "../../src/enum.js";
import Tracker from "../../src/tracker.js";
import Assets from "../../src/ui/assets.js";
import Label from "../../src/ui/components/label.js";
import Checkbox from "../../src/ui/components/checkbox.js";
import Dropdown from "../../src/ui/components/dropdown.js";
import UI from "../../src/ui/ui.js";

function setProps(target, props){
	if (!target || !props) return;

	const hasLayout = (
		props.left !== undefined || props.top !== undefined ||
		props.width !== undefined || props.height !== undefined ||
		props.visible !== undefined
	);

	if (hasLayout && typeof target.setDimensions === "function"){
		target.setDimensions({
			left: props.left,
			top: props.top,
			width: props.width,
			height: props.height,
			visible: props.visible
		});
	}

	if (props.active !== undefined && target.isActive !== undefined) target.isActive = !!props.active;
	if (props.disabled !== undefined && target.isDisabled !== undefined) target.isDisabled = !!props.disabled;

	for (const [key, value] of Object.entries(props)){
		if (key === "left" || key === "top" || key === "width" || key === "height" || key === "visible" || key === "active" || key === "disabled") continue;
		target[key] = value;
	}
}

let LoopCreator = function() {

	var me = new Panel();
	me.name = "LoopCreator";
	me.hide();

	me.renderOverride = function() {
		me.clearCanvas();
		var mH = me.menuHeight || 0;
		if (mH > 0) {
			me.ctx.fillStyle = "#223155";
			me.ctx.fillRect(0, 0, me.width, mH);
		}
		me.children.forEach(function(elm) { elm.render(); });
	};

	// Called whenever loop markers move so external spinboxes can stay in sync.
	me.onLoopMarkerChange = null;

	var instrument;
	var originalData;                            // Float32Array snapshot at open time
	var origLoopStart = 0, origLoopLength = 0;   // loop position at open time (for cancel)
	var loopStart = 0, loopLength = 0, loopEnd = 0, dataLen = 0;
	var isActive = false;
	var snapToZero = false;

	// Zoom state (synced from the main waveform view)
	var lcZoomStart = 0, lcZoomLength = 0;

	// Three independent region sizes (in samples)
	var tailSize    = 0;   // cyan:   tail audio blended into loop start
	var headSize    = 0;   // orange: head audio blended into loop end
	var loopEndSize = 0;   // purple: loop-end audio blended into pre-loop head

	// Max sizes (recomputed whenever loop markers move)
	var maxTailSize = 0, maxHeadSize = 0, maxLoopEndSize = 0;

	var blendTail    = 0.5;
	var blendHead    = 0.5;
	var blendLoopEnd = 0.5;

	// Volume of the ORIGINAL sample within each blend region (0–1, vertically dragged).
	// The fade shape is the mirror of the blend triangle so they crossfade naturally.
	var origBlendTail = 1.0, origBlendHead = 1.0, origBlendLoopEnd = 1.0;

	// Computed blend layers (deltas to ADD on top of original audio)
	var headModLayer = new Float32Array(0);  // purple
	var loopEndLayer = new Float32Array(0);  // orange
	var tailLayer    = new Float32Array(0);  // cyan

	var HANDLE_W   = 4;
	var HANDLE_H   = 32;


	me.onPreviewUpdate = null;   // called after applyPreview so waveForm can redraw
	me.onClose         = null;   // called after save or cancel so sampleView can restore menu

	// Drag state
	var dragging       = null;
	var dragStartSize  = 0;
	var dragStartLoop  = 0;
	var dragStartBlend = 0;

	// ── waveform display ──────────────────────────────────────────────────────

	var waveDisplay = new UIElement();
	waveDisplay.name = "LoopCreatorWave";
	waveDisplay.zIndex = 1;

	waveDisplay.render = function() {
		if (this.needsRendering) {
			this.ctx.clearRect(0, 0, this.width, this.height);
			drawWave(this.ctx, this.width, this.height);
			this.needsRendering = false;
		}
		this.parentCtx.drawImage(this.canvas, this.left, this.top, this.width, this.height);
	};

	function handleXfromSample(samplePos, W) {
		var zLen = lcZoomLength || dataLen;
		return Math.floor(((samplePos - lcZoomStart) / zLen) * W);
	}

	var MARKER_HIT   = 6;
	var BLEND_HIT_Y  = 6;
	var BLEND_MARGIN = 10;

	function blendToY(blend, waveH) {
		return BLEND_MARGIN + (1 - blend) * (waveH - BLEND_MARGIN * 2);
	}

	function hitTarget(x, y, W, waveH) {
		if (!dataLen || !W) return null;

		// 1. Green orig-blend triangles (x range + y proximity, like colored blend triangles)
		if (tailSize > 0) {
			var x0 = handleXfromSample(loopStart, W);
			var x1 = handleXfromSample(loopStart + tailSize, W);
			if (x >= x0 && x <= x1 && Math.abs(y - blendToY(origBlendTail, waveH)) <= BLEND_HIT_Y)
				return "origTail";
		}
		if (headSize > 0) {
			var x0 = handleXfromSample(loopEnd - headSize, W);
			var x1 = handleXfromSample(loopEnd, W);
			if (x >= x0 && x <= x1 && Math.abs(y - blendToY(origBlendHead, waveH)) <= BLEND_HIT_Y)
				return "origHead";
		}
		if (loopEndSize > 0) {
			var x0 = handleXfromSample(loopStart - loopEndSize, W);
			var x1 = handleXfromSample(loopStart, W);
			if (x >= x0 && x <= x1 && Math.abs(y - blendToY(origBlendLoopEnd, waveH)) <= BLEND_HIT_Y)
				return "origLoopEnd";
		}

		// 2. Blend-size handles — only when Y is inside the drawn handle bar
		var handleMidY = Math.floor(waveH / 2);
		var handleTop  = handleMidY - Math.floor(HANDLE_H / 2);
		var handleBot  = handleTop + HANDLE_H;
		if (y >= handleTop && y <= handleBot) {
			if (Math.abs(x - handleXfromSample(loopStart + tailSize,    W)) <= HANDLE_W) return "tail";
			if (Math.abs(x - handleXfromSample(loopEnd   - headSize,    W)) <= HANDLE_W) return "head";
			if (Math.abs(x - handleXfromSample(loopStart - loopEndSize, W)) <= HANDLE_W) return "loopEnd";
		}

		// 2. Blend center lines (x range + y proximity)
		if (tailSize > 0) {
			var x0 = handleXfromSample(loopStart, W);
			var x1 = handleXfromSample(loopStart + tailSize, W);
			if (x >= x0 && x <= x1 && Math.abs(y - blendToY(blendTail, waveH)) <= BLEND_HIT_Y)
				return "blendTail";
		}
		if (headSize > 0) {
			var x0 = handleXfromSample(loopEnd - headSize, W);
			var x1 = handleXfromSample(loopEnd, W);
			if (x >= x0 && x <= x1 && Math.abs(y - blendToY(blendHead, waveH)) <= BLEND_HIT_Y)
				return "blendHead";
		}
		if (loopEndSize > 0) {
			var x0 = handleXfromSample(loopStart - loopEndSize, W);
			var x1 = handleXfromSample(loopStart, W);
			if (x >= x0 && x <= x1 && Math.abs(y - blendToY(blendLoopEnd, waveH)) <= BLEND_HIT_Y)
				return "blendLoopEnd";
		}

		// 3. Loop markers — full vertical line, hit anywhere outside a handle box
		if (Math.abs(x - handleXfromSample(loopStart, W)) <= MARKER_HIT) return "markerStart";
		if (Math.abs(x - handleXfromSample(loopEnd,   W)) <= MARKER_HIT) return "markerEnd";

		return null;
	}

	waveDisplay.onDragStart = function(touchData) {
		var waveH = this.height;
		var adjY  = touchData.startY;
		if (adjY < 0) return;
		var hit   = hitTarget(touchData.startX, adjY, this.width, waveH);
		if (!hit) return;
		dragging = hit;
		if      (hit === "markerStart")  { dragStartLoop  = loopStart;   }
		else if (hit === "markerEnd")    { dragStartLoop  = loopEnd;     }
		else if (hit === "blendTail")     { dragStartBlend = blendTail;      }
		else if (hit === "blendHead")     { dragStartBlend = blendHead;      }
		else if (hit === "blendLoopEnd")  { dragStartBlend = blendLoopEnd;   }
		else if (hit === "origTail")      { dragStartBlend = origBlendTail;  }
		else if (hit === "origHead")      { dragStartBlend = origBlendHead;  }
		else if (hit === "origLoopEnd")   { dragStartBlend = origBlendLoopEnd;}
		else {
			dragStartSize = hit === "tail"    ? tailSize
			              : hit === "head"    ? headSize
			              :                    loopEndSize;
		}
	};

	waveDisplay.onDrag = function(touchData) {
		if (!dragging) return;
		var W     = this.width;
		var waveH = this.height;
		var spp   = (lcZoomLength || dataLen) / W;
		var dx    = Math.round(touchData.deltaX * spp);

		if (dragging === "markerStart") {
			var rawStart = Math.max(0, Math.min(loopEnd - 2, dragStartLoop + dx));
			loopStart  = snapToZero ? Math.min(nearestZeroCrossing(rawStart), loopEnd - 2) : rawStart & ~1;
			loopLength = loopEnd - loopStart;
			recomputeMaxes();
			if (me.onLoopMarkerChange) me.onLoopMarkerChange(loopStart, loopLength);
		} else if (dragging === "markerEnd") {
			var rawEnd = Math.max(loopStart + 2, Math.min(dataLen, dragStartLoop + dx));
			loopEnd    = snapToZero ? Math.max(nearestZeroCrossing(rawEnd), loopStart + 2) : rawEnd & ~1;
			loopLength = loopEnd - loopStart;
			recomputeMaxes();
			if (me.onLoopMarkerChange) me.onLoopMarkerChange(loopStart, loopLength);
		} else if (dragging === "blendTail") {
			blendTail    = Math.max(0, Math.min(1, dragStartBlend - touchData.deltaY / (waveH - BLEND_MARGIN * 2)));
		} else if (dragging === "blendHead") {
			blendHead    = Math.max(0, Math.min(1, dragStartBlend - touchData.deltaY / (waveH - BLEND_MARGIN * 2)));
		} else if (dragging === "blendLoopEnd") {
			blendLoopEnd = Math.max(0, Math.min(1, dragStartBlend - touchData.deltaY / (waveH - BLEND_MARGIN * 2)));
		} else if (dragging === "origTail") {
			origBlendTail    = Math.max(0, Math.min(1, dragStartBlend - touchData.deltaY / (waveH - BLEND_MARGIN * 2)));
		} else if (dragging === "origHead") {
			origBlendHead    = Math.max(0, Math.min(1, dragStartBlend - touchData.deltaY / (waveH - BLEND_MARGIN * 2)));
		} else if (dragging === "origLoopEnd") {
			origBlendLoopEnd = Math.max(0, Math.min(1, dragStartBlend - touchData.deltaY / (waveH - BLEND_MARGIN * 2)));
		} else if (dragging === "tail") {
			tailSize = Math.max(0, Math.min(maxTailSize,    dragStartSize + dx));
		} else if (dragging === "head") {
			headSize = Math.max(0, Math.min(maxHeadSize,    dragStartSize - dx));
		} else {
			loopEndSize = Math.max(0, Math.min(maxLoopEndSize, dragStartSize - dx));
		}

		computeLayers();
	};

	waveDisplay.onHover = function() {
		var waveH = this.height;
		var adjY  = this.eventY;
		var hit   = dragging || (adjY >= 0 ? hitTarget(this.eventX, adjY, this.width, waveH) : null);
		UI.setCursor(cursorForTarget(hit));
	};

	waveDisplay.onHoverExit = function() {
		if (!dragging) UI.setCursor("default");
	};

	waveDisplay.onTouchUp = function() {
		dragging = null;
		UI.setCursor("default");
	};

	waveDisplay.onMouseWheel = function(touchData) {
		if (me.onMouseWheel) me.onMouseWheel(touchData);
	};

	function recomputeMaxes() {
		maxLoopEndSize = Math.max(0, Math.min(loopStart, loopLength));
		maxTailSize    = Math.max(0, Math.min(loopLength, dataLen - loopEnd));
		maxHeadSize    = Math.max(0, Math.min(loopLength, loopStart));
		tailSize    = Math.min(tailSize,    maxTailSize);
		headSize    = Math.min(headSize,    maxHeadSize);
		loopEndSize = Math.min(loopEndSize, maxLoopEndSize);
	}

	function nearestZeroCrossing(pos) {
		if (!originalData || !dataLen) return pos & ~1;
		var maxSearch = Math.min(8000, Math.floor(dataLen / 4));
		for (var d = 0; d <= maxSearch; d++) {
			var r = pos + d;
			if (r > 0 && r < dataLen && originalData[r - 1] * originalData[r] <= 0)
				return r & ~1;
			if (d > 0) {
				var l = pos - d;
				if (l > 0 && l < dataLen && originalData[l - 1] * originalData[l] <= 0)
					return l & ~1;
			}
		}
		return pos & ~1;
	}

	// ── layer computation + live preview ──────────────────────────────────────

	function computeLayers() {
		if (!originalData || !dataLen) return;

		var effTail    = Math.max(0, Math.min(tailSize,    maxTailSize));
		var effHead    = Math.max(0, Math.min(headSize,    maxHeadSize));
		var effLoopEnd = Math.max(0, Math.min(loopEndSize, maxLoopEndSize));

		headModLayer = new Float32Array(effLoopEnd);
		loopEndLayer = new Float32Array(effHead);
		tailLayer    = new Float32Array(effTail);

		// Step 1: loop-end audio → pre-loop head (purple)
		for (var i = 0; i < effLoopEnd; i++) {
			var fade = effLoopEnd > 1 ? i / (effLoopEnd - 1) : 1;
			headModLayer[i] = originalData[loopEnd - effLoopEnd + i] * fade * blendLoopEnd;
		}

		// Step 2: modified head → loop end (orange)
		for (var i = 0; i < effHead; i++) {
			var fade = effHead > 1 ? i / (effHead - 1) : 1;
			var srcIdx = loopStart - effHead + i;
			var headSample = originalData[srcIdx];
			var purpleIdx = srcIdx - (loopStart - effLoopEnd);
			if (purpleIdx >= 0 && purpleIdx < effLoopEnd) headSample += headModLayer[purpleIdx];
			loopEndLayer[i] = headSample * fade * blendHead;
		}

		// Step 3: tail audio → loop start (cyan)
		for (var i = 0; i < effTail; i++) {
			var fade = effTail > 1 ? 1 - i / (effTail - 1) : 1;
			tailLayer[i] = originalData[loopEnd + i] * fade * blendTail;
		}

		applyPreview();

		waveDisplay.needsRendering = true;
		me.refresh();
		if (me.onPreviewUpdate) me.onPreviewUpdate();
	}

	// Write the current blend into instrument.sample.data so playback sounds correct.
	// The full sample is rebuilt from originalData each time to stay idempotent.
	function applyPreview() {
		if (!instrument) return;
		var sampleData = instrument.sample.data;

		// Reset to original
		for (var i = 0; i < dataLen; i++) sampleData[i] = originalData[i];

		// Purple: wide end (left) pinned at 1.0, point end (right/loopStart) fades to origBlendLoopEnd
		for (var i = 0; i < headModLayer.length; i++) {
			var pos = loopStart - headModLayer.length + i;
			var t   = headModLayer.length > 1 ? i / (headModLayer.length - 1) : 0;
			sampleData[pos] = clamp(originalData[pos] * (1 - (1 - origBlendLoopEnd) * t) + headModLayer[i]);
		}

		// Orange: wide end (left) pinned at 1.0, point end (right/loopEnd) fades to origBlendHead
		for (var i = 0; i < loopEndLayer.length; i++) {
			var pos = loopEnd - loopEndLayer.length + i;
			var t   = loopEndLayer.length > 1 ? i / (loopEndLayer.length - 1) : 0;
			sampleData[pos] = clamp(originalData[pos] * (1 - (1 - origBlendHead) * t) + loopEndLayer[i]);
		}

		// Cyan: point end (left/loopStart) fades to origBlendTail, wide end (right) pinned at 1.0
		for (var i = 0; i < tailLayer.length; i++) {
			var t = tailLayer.length > 1 ? i / (tailLayer.length - 1) : 0;
			sampleData[loopStart + i] = clamp(originalData[loopStart + i] * (origBlendTail + (1 - origBlendTail) * t) + tailLayer[i]);
		}

		markSampleDataChanged(instrument.sample);

// Keep loop markers in sync for correct loop playback
		instrument.sample.loop.start  = loopStart;
		instrument.sample.loop.length = loopLength;
	}

	// ── drawing ───────────────────────────────────────────────────────────────

	function drawWave(ctx, W, H) {
		var waveH = H;

		if (!originalData || !dataLen || W < 2 || waveH < 4) return;

		ctx.save();

		var mid    = waveH / 2;
		var maxAmp = waveH / 2 - 2;

		// loop region tint
		var lsX = handleXfromSample(loopStart, W);
		var leX = handleXfromSample(loopEnd,   W);
		ctx.fillStyle = "rgba(100, 130, 220, 0.10)";
		ctx.fillRect(lsX, 0, leX - lsX, waveH);

		// loop boundary markers with drag triangles
		ctx.fillStyle = "rgba(241, 220, 71, 0.9)";
		ctx.fillRect(lsX, 0, dragging === "markerStart" ? 2 : 1, waveH);
		ctx.fillRect(lsX - 4, 0, 4, 8);
		ctx.beginPath();
		ctx.moveTo(lsX - 5, waveH / 2 - 6);
		ctx.lineTo(lsX - 5, waveH / 2 + 6);
		ctx.lineTo(lsX - 11, waveH / 2);
		ctx.closePath();
		ctx.fill();

		ctx.fillRect(leX, 0, dragging === "markerEnd" ? 2 : 1, waveH);
		ctx.fillRect(leX + 1, 0, 4, 8);
		ctx.beginPath();
		ctx.moveTo(leX + 5, waveH / 2 - 6);
		ctx.lineTo(leX + 5, waveH / 2 + 6);
		ctx.lineTo(leX + 11, waveH / 2);
		ctx.closePath();
		ctx.fill();

		// blend layers
		if (tailSize > 0)
			drawLayer(ctx, tailLayer,    loopStart,             W, waveH, mid, maxAmp,
				"rgba(0, 210, 230, 0.85)", "rgba(0, 210, 230, 0.13)");
		if (headSize > 0)
			drawLayer(ctx, loopEndLayer, loopEnd - headSize,    W, waveH, mid, maxAmp,
				"rgba(255, 140, 50, 0.85)", "rgba(255, 140, 50, 0.13)");
		if (loopEndSize > 0)
			drawLayer(ctx, headModLayer, loopStart - loopEndSize, W, waveH, mid, maxAmp,
				"rgba(180, 80, 255, 0.85)", "rgba(180, 80, 255, 0.13)");

		// blend center lines (drag vertically to change blend volume)
		// wideAtStart=true  → wide (8px) end at sampleStart (high-volume side), point at sampleEnd
		// wideAtStart=false → wide (8px) end at sampleEnd   (high-volume side), point at sampleStart
		drawBlendLine(ctx, blendTail,    loopStart,               loopStart + tailSize,    W, waveH,
			"rgba(0, 210, 230,",  dragging === "blendTail",    true);   // tail fades 1→0, loud at start
		drawBlendLine(ctx, blendHead,    loopEnd - headSize,      loopEnd,                 W, waveH,
			"rgba(255, 140, 50,", dragging === "blendHead",    false);  // head fades 0→1, loud at end
		drawBlendLine(ctx, blendLoopEnd, loopStart - loopEndSize, loopStart,               W, waveH,
			"rgba(180, 80, 255,", dragging === "blendLoopEnd", false);  // loopEnd fades 0→1, loud at end

		// Green triangles: original sample volume in each blend region (reversed direction).
		// Tail original: mirrors cyan → 0→1 (point at left/loopStart, wide at right)  → wideAtStart=false
		// Head original: mirrors orange → 1→0 (wide at left, point at right/loopEnd)  → wideAtStart=true
		// LoopEnd original: mirrors purple → 1→0 (wide at left, point at right)       → wideAtStart=true
		var greenColor = "rgba(120, 255, 50,";
		if (tailSize > 0)
			drawBlendLine(ctx, origBlendTail,    loopStart,               loopStart + tailSize,    W, waveH,
				greenColor, dragging === "origTail",    false, true);
		if (headSize > 0)
			drawBlendLine(ctx, origBlendHead,    loopEnd - headSize,      loopEnd,                 W, waveH,
				greenColor, dragging === "origHead",    true,  true);
		if (loopEndSize > 0)
			drawBlendLine(ctx, origBlendLoopEnd, loopStart - loopEndSize, loopStart,               W, waveH,
				greenColor, dragging === "origLoopEnd", true,  true);

		// blend-size handles at outer edge of each region
		var handleMidY = Math.floor(waveH / 2);
		drawHandle(ctx, handleXfromSample(loopStart + tailSize, W),
			handleMidY, "rgba(0, 210, 230, 0.95)", dragging === "tail");
		if (maxHeadSize > 0)
			drawHandle(ctx, handleXfromSample(loopEnd - headSize, W),
				handleMidY, "rgba(255, 140, 50, 0.95)", dragging === "head");
		if (maxLoopEndSize > 0)
			drawHandle(ctx, handleXfromSample(loopStart - loopEndSize, W),
				handleMidY, "rgba(180, 80, 255, 0.95)", dragging === "loopEnd");

		// legend at bottom of waveform area
		var legendY = waveH - 6;
		var legendX = 8;
		ctx.font = "10px monospace";
		[
			["rgba(0,210,230,0.9)",   "Tail → loop start"],
			["rgba(255,140,50,0.9)",  "Head → loop end"],
			["rgba(180,80,255,0.9)",  "Loop-end → pre-loop"]
		].forEach(function(entry) {
			ctx.fillStyle = entry[0];
			ctx.fillRect(legendX, legendY - 8, 8, 8);
			ctx.fillStyle = "rgba(200,200,200,0.7)";
			ctx.fillText(entry[1], legendX + 12, legendY);
			legendX += 145;
		});

		ctx.restore();
	}

	function drawHandle(ctx, x, midY, color, active) {
		var hh  = HANDLE_H;
		var top = midY - Math.floor(hh / 2);
		ctx.fillStyle   = color;
		ctx.globalAlpha = active ? 1.0 : 0.7;
		ctx.fillRect(x - 2, top, 4, hh);
		ctx.globalAlpha = 1.0;
	}

	function drawBlendLine(ctx, blend, sampleStart, sampleEnd, W, waveH, colorBase, active, wideAtStart, dimmed) {
		if (sampleEnd <= sampleStart) return;
		var x0 = handleXfromSample(sampleStart, W);
		var x1 = handleXfromSample(sampleEnd,   W);
		if (x1 <= x0) return;
		var y  = Math.round(blendToY(blend, waveH));
		var hh = 4; // half of 8px total height

		// Filled triangle: wide end (8px) toward high-volume side, point toward zero
		ctx.beginPath();
		if (wideAtStart) {
			ctx.moveTo(x0, y - hh);
			ctx.lineTo(x0, y + hh);
			ctx.lineTo(x1, y);
		} else {
			ctx.moveTo(x1, y - hh);
			ctx.lineTo(x1, y + hh);
			ctx.lineTo(x0, y);
		}
		ctx.closePath();
		var fillA   = dimmed ? (active ? " 0.35)" : " 0.15)") : (active ? " 0.85)" : " 0.55)");
		var strokeA = dimmed ? (active ? " 0.55)" : " 0.30)") : (active ? " 1.0)"  : " 0.9)" );
		ctx.fillStyle   = colorBase + fillA;
		ctx.fill();
		ctx.strokeStyle = colorBase + strokeA;
		ctx.lineWidth = active ? 1.5 : 1;
		ctx.stroke();
	}

	function drawLayer(ctx, layerData, sampleStart, W, waveH, mid, maxAmp, lineColor, fillColor) {
		var S = layerData.length;
		if (S === 0) return;
		var startX = handleXfromSample(sampleStart, W);
		var endX   = handleXfromSample(sampleStart + S, W);
		var pxW    = endX - startX;
		if (pxW <= 0) return;
		ctx.fillStyle = fillColor;
		ctx.fillRect(startX, 0, pxW, waveH);
		ctx.strokeStyle = lineColor;
		ctx.lineWidth = 1;
		ctx.beginPath();
		for (var i = 0; i < pxW; i++) {
			var v = layerData[Math.floor((i / pxW) * S)] * -maxAmp;
			if (i === 0) ctx.moveTo(startX + i, mid + v);
			else         ctx.lineTo(startX + i, mid + v);
		}
		ctx.stroke();
	}

	me.addChild(waveDisplay);

	// ── menu-bar controls (rendered in the top menuHeight strip) ─────────────

	me.menuHeight = 0;

	var loopCreatorLabel = new Label(0, 0, 20, 20);
	loopCreatorLabel.label = "Create Loop";
	loopCreatorLabel.font = UI.font.small;
	me.addChild(loopCreatorLabel);

var loopSaveButton = Assets.generate("buttonLight");
	loopSaveButton.label = "Apply";
	loopSaveButton.onClick = function() { saveLoop(); };
	me.addChild(loopSaveButton);

	var loopCancelButton = Assets.generate("buttonLight");
	loopCancelButton.label = "Cancel";
	loopCancelButton.onClick = function() { cancelLoop(); };
	me.addChild(loopCancelButton);

	var snapCheckbox = new Checkbox();
	snapCheckbox.onToggle = function(checked) { snapToZero = checked; };
	me.addChild(snapCheckbox);

	var snapLabel = new Label(0, 0, 20, 20);
	snapLabel.label = "Snap to zero";
	snapLabel.font = UI.font.ft;
	snapLabel.onClick = function() { snapCheckbox.toggle(); };
	me.addChild(snapLabel);

	var presetDropdown = new Dropdown();
	setProps(presetDropdown, {
		label: "Presets",
		labelPosition: "left",
		labelWidth: 64,
		labelFont: UI.font.ft,
		itemFont: UI.font.ft,
		itemWidth: 120,
		items: [
			{ label: "Select", value: 0 },
			{ label: "Fade in Head", value: 1 },
			{ label: "Fade out Tail", value: 2 },
			{ label: "Cross Fade", value: 3 },
		],
		onChange: function(index, item) {
			applyPreset(item.value);
		}
	});
	me.addChild(presetDropdown);

	function snapMarkersToZero() {
		snapToZero = true;
		snapCheckbox.setState(true, true);
		var newStart = nearestZeroCrossing(loopStart);
		var newEnd   = nearestZeroCrossing(loopEnd);
		if (newEnd <= newStart) newEnd = (newStart + 2) & ~1;
		loopStart  = newStart;
		loopEnd    = newEnd;
		loopLength = loopEnd - loopStart;
		recomputeMaxes();
		if (me.onLoopMarkerChange) me.onLoopMarkerChange(loopStart, loopLength);
	}

	function applyPreset(value) {
		let presetValues = [
			null,
			[maxHeadSize,1,0,0,0,1,0,0,1],
			[0,0,1,maxTailSize,1,0,0,0,1],
			[maxHeadSize>>1,0.5,0.5,maxTailSize>>1,0.5,0.5,maxLoopEndSize>>1,0.5,0.5],
		]

		let preset = presetValues[value];
		if (preset && preset.length) {
			headSize  = preset[0];
			blendHead = preset[1];
			origBlendHead = preset[2];
			tailSize = preset[3];
			blendTail = preset[4];
			origBlendTail = preset[5];
			loopEndSize = preset[6];
			blendLoopEnd = preset[7];
			origBlendLoopEnd = preset[8];
			computeLayers();
		}
	}

	function setControlsVisible(show) {
		if (show) {
			loopCreatorLabel.show();
			loopSaveButton.show();
			loopCancelButton.show();
			snapCheckbox.show();
			snapLabel.show();
			presetDropdown.show();
		} else {
			loopCreatorLabel.hide();
			loopSaveButton.hide();
			loopCancelButton.hide();
			snapCheckbox.hide();
			snapLabel.hide();
			presetDropdown.hide();
		}
	}
	setControlsVisible(false);

	// ── public API ────────────────────────────────────────────────────────────

	me.save = saveLoop;
	me.cancel = cancelLoop;

	// ── save / cancel ─────────────────────────────────────────────────────────

	function saveLoop() {
		if (!instrument || !originalData) return;

		// The preview is already live in instrument.sample.data — just register undo.
		var undoFrom = Math.max(0, loopStart - Math.max(loopEndLayer.length, headModLayer.length));
		var undoTo   = Math.max(loopEnd, Math.min(dataLen, loopStart + tailLayer.length));

		var editAction = StateManager.createSampleUndo(SELECTION.REPLACE, undoFrom, undoTo - undoFrom);
		editAction.name      = "Create Loop";
		editAction.data      = Array.from(originalData.slice(undoFrom, undoTo));
		editAction.dataTo    = Array.from(instrument.sample.data.slice(undoFrom, undoTo));
		editAction.loopStart = origLoopStart;
		editAction.loopLength = origLoopLength;
		StateManager.registerEdit(editAction);

		setControlsVisible(false);
		isActive = false;
		me.hide();
		if (me.onClose) me.onClose();
		EventBus.trigger(EVENT.instrumentChange, Tracker.getCurrentInstrumentIndex());
	}

	function restoreInstrumentData() {
		if (instrument && originalData) {
			instrument.sample.data = Array.from(originalData);
			markSampleDataChanged(instrument.sample);
			instrument.sample.loop.start  = origLoopStart;
			instrument.sample.loop.length = origLoopLength;
		}
	}

	function cancelLoop() {
		isActive = false;
		if (instrument && originalData) {
			restoreInstrumentData();
			EventBus.trigger(EVENT.instrumentChange, Tracker.getCurrentInstrumentIndex());
		}
		setControlsVisible(false);
		me.hide();
		if (me.onClose) me.onClose();
	}

	function clamp(v) { return v < -1 ? -1 : v > 1 ? 1 : v; }

	function cursorForTarget(hit) {
		if (!hit) return "default";
		if (hit === "blendTail"   || hit === "blendHead"   || hit === "blendLoopEnd" ||
		    hit === "origTail"    || hit === "origHead"    || hit === "origLoopEnd")
			return "ns-resize";
		return "ew-resize";
	}

	// ── public zoom sync ─────────────────────────────────────────────────────

	me.setZoom = function(state) {
		lcZoomStart  = state.zoomStart  || 0;
		lcZoomLength = state.zoomLength || 0;
		waveDisplay.needsRendering = true;
		me.refresh();
	};

	// ── public setters (called by external spinboxes while overlay is active) ──

	me.setLoopStart = function(start) {
		if (!dataLen) return;
		loopStart  = Math.max(0, Math.min(start, loopEnd - 2)) & ~1;
		loopLength = loopEnd - loopStart;
		recomputeMaxes();
		computeLayers();
	};

	me.setLoopLength = function(length) {
		if (!dataLen) return;
		loopLength = Math.max(2, Math.min(length, dataLen - loopStart)) & ~1;
		loopEnd    = loopStart + loopLength;
		recomputeMaxes();
		computeLayers();
	};

	function refreshFromInstrument() {
		if (!instrument || !instrument.sample || !instrument.sample.data) return;
		loopStart  = instrument.sample.loop.start;
		loopLength = instrument.sample.loop.length;
		loopEnd    = loopStart + loopLength;
		dataLen    = instrument.sample.data.length;
		originalData = new Float32Array(instrument.sample.data);
		recomputeMaxes();
		computeLayers();
	}

	EventBus.on(EVENT.instrumentChange, function(index) {
		if (!isActive) return;
		restoreInstrumentData();
		isActive = false;
		var newInstr = Tracker.getInstrument(index);
		if (newInstr && newInstr.sample && newInstr.sample.data && newInstr.sample.data.length) {
			me.open(newInstr);
		} else {
			setControlsVisible(false);
			me.hide();
			if (me.onClose) me.onClose();
		}
	});

	// ── open ──────────────────────────────────────────────────────────────────

	me.open = function(instr) {
		instrument = instr;
		if (!instr || !instr.sample || !instr.sample.data || !instr.sample.data.length) {
			me.hide();
			return;
		}

		var needsDefaultLoop = !instr.sample.loop.enabled || instr.sample.loop.length < 2;

		loopStart  = instr.sample.loop.start;
		loopLength = instr.sample.loop.length;
		loopEnd    = loopStart + loopLength;
		dataLen    = instr.sample.data.length;
		lcZoomStart  = 0;
		lcZoomLength = 0;

		// Capture originals for cancel restore
		origLoopStart  = loopStart;
		origLoopLength = loopLength;
		originalData   = new Float32Array(instr.sample.data);

		if (needsDefaultLoop) {
			var defaultStart = nearestZeroCrossing(Math.floor(dataLen * 0.6));
			var defaultEnd   = nearestZeroCrossing(Math.floor(dataLen * 0.85));
			if (defaultEnd <= defaultStart) defaultEnd = (defaultStart + 2) & ~1;
			loopStart  = defaultStart;
			loopEnd    = defaultEnd;
			loopLength = loopEnd - loopStart;
			instr.sample.loop.start   = loopStart;
			instr.sample.loop.length  = loopLength;
			instr.sample.loop.enabled = true;
			origLoopStart  = loopStart;
			origLoopLength = loopLength;
		}

		recomputeMaxes();
		tailSize    = Math.floor(maxTailSize    / 4);
		headSize    = Math.floor(maxHeadSize    / 4);
		loopEndSize = Math.floor(maxLoopEndSize / 4);

		blendTail = blendHead = blendLoopEnd = 0.5;
		origBlendTail = origBlendHead = origBlendLoopEnd = 1.0;
		snapToZero = false;
		snapCheckbox.setState(false, true);

		if (needsDefaultLoop) {
			applyPreset(3);
			presetDropdown.setSelectedIndex(3, true);
		} else {
			computeLayers();
			presetDropdown.setSelectedIndex(0, true);
		}
		setControlsVisible(true);
		isActive = true;
		me.show();
		me.onResize();
	};

	// ── layout ────────────────────────────────────────────────────────────────

	me.onResize = function() {
		if (!me.isVisible()) return;
		var mH  = me.menuHeight || 0;
		var W   = me.width;
		var btnW = 70, btnGap = 2, snapGap = 6;
		var cbW = 14, cbH = 14, snapLabelW = 80;
		var presetW = presetDropdown.labelWidth + presetDropdown.itemWidth, presetGap = 8;

		var cancelLeft    = W - btnW;
		var saveLeft      = cancelLeft - btnGap - btnW;
		var snapLabelLeft = saveLeft - snapGap - snapLabelW;
		var snapCbLeft    = snapLabelLeft - snapGap - cbW;
		var presetLeft    = snapCbLeft - presetGap - presetW;

		var titleWidth = Math.max(0, presetLeft - 10);
		setProps(loopCreatorLabel, { left: 6, top: 6, width: titleWidth, height: mH - 6, font: UI.font.small });
		setProps(presetDropdown, { left: presetLeft, top: Math.floor((mH - 20) / 2), width: presetW, height: 20 });
		setProps(snapCheckbox, { left: snapCbLeft, top: Math.floor((mH - cbH) / 2), width: cbW, height: cbH });
		setProps(snapLabel, { left: snapLabelLeft, top: 6, width: snapLabelW, height: mH - 6, font: UI.font.small });
		setProps(loopSaveButton, { left: saveLeft, top: 0, width: btnW, height: mH });
		setProps(loopCancelButton, { left: cancelLeft, top: 0, width: btnW, height: mH });

		waveDisplay.setPosition(0, mH);
		waveDisplay.setSize(W, me.height - mH);
		waveDisplay.needsRendering = true;
		me.refresh();
	};

	return me;
};

export default LoopCreator;
