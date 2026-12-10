import {markSampleDataChanged} from "../../src/audio/sampleBuffer.js";
import Panel from "../../src/ui/components/panel.js";
import UIElement from "../../src/ui/components/element.js";
import Scale9Panel from "../../src/ui/components/scale9.js";
import StateManager from "../../src/ui/stateManager.js";
import EventBus from "../../src/eventBus.js";
import {EVENT, SELECTION} from "../../src/enum.js";
import Tracker from "../../src/tracker.js";
import Assets from "../../src/ui/assets.js";
import Label from "../../src/ui/components/label.js";
import Knob from "../../src/ui/components/knob.js";
import AudioProcessing from "../../src/audio/audioprocessing.js";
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

let HissReductionPanel = function() {

    var me = new Panel();
    me.name = "HissReductionPanel";
    me.hide();

    me.renderOverride = function() {
        me.clearCanvas();
        var mH = me.menuHeight || 0;
        if (mH > 0) {
            me.ctx.fillStyle = "#151f35";
            me.ctx.fillRect(0, 0, me.width, mH);
            me.ctx.fillStyle = "#253555";
            me.ctx.fillRect(0, mH - 1, me.width, 1);
        }
        me.children.forEach(function(elm) { elm.render(); });
    };

    me.onPreviewUpdate = null;
    me.onClose = null;

    var instrument;
    var originalData;
    var dataLen   = 0;
    var envArray  = null;
    var grArray   = null;

    // Per-bit-depth persisted parameters (survive close/reopen)
    var savedParams = {
        16: { threshold: 16, release: 150, reduction: 90  },
        8:  { threshold: 20, release: 150, reduction: 93  }
    };
    var currentBits = 16;

    // Live param accessors (always point into the active savedParams entry)
    function getParam(key)      { return savedParams[currentBits][key]; }
    function setParam(key, val) { savedParams[currentBits][key] = val; }

    // ── Knob value mappings ───────────────────────────────────────────────────
    function knobToThreshold(k) { return Math.max(1,  Math.min(40,  Math.round(1  + k * 39  / 100))); }
    function knobToRelease(k)   { return Math.max(10, Math.min(500, Math.round((10 + k * 490 / 100) / 10) * 10)); }
    function knobToReduction(k) { return Math.max(10, Math.min(99,  Math.round(10 + k * 89  / 100))); }

    function thresholdToKnob(p) { return Math.max(0, Math.min(100, (p - 1)  * 100 / 39)); }
    function releaseToKnob(p)   { return Math.max(0, Math.min(100, (p - 10) * 100 / 490)); }
    function reductionToKnob(p) { return Math.max(0, Math.min(100, (p - 10) * 100 / 89)); }

    // ── Menu-bar controls (title + save/cancel only) ──────────────────────────

    me.menuHeight = 0;

    var titleLabel = new Label(0, 0, 20, 20);
    titleLabel.label = "Hiss Reduction";
    titleLabel.font = UI.font.small;
    me.addChild(titleLabel);

    function updateTitleLabel() {
        var suffix = currentBits === 8 ? " (8-bit)" : "";
        setProps(titleLabel, { label: "Hiss Reduction" + suffix });
    }

    var saveButton = Assets.generate("buttonLight");
    saveButton.label = "Apply";
    saveButton.onClick = function() { saveResult(); };
    me.addChild(saveButton);

    var cancelButton = Assets.generate("buttonLight");
    cancelButton.label = "Cancel";
    cancelButton.onClick = function() { cancelResult(); };
    me.addChild(cancelButton);

    // ── Waveform visualisation ────────────────────────────────────────────────

    var waveDisplay = new UIElement();
    waveDisplay.name = "HissReductionWave";
    waveDisplay.zIndex = 1;

    waveDisplay.render = function() {
        if (this.needsRendering) {
            this.ctx.clearRect(0, 0, this.width, this.height);
            drawVisualization(this.ctx, this.width, this.height);
            this.needsRendering = false;
        }
        this.parentCtx.drawImage(this.canvas, this.left, this.top, this.width, this.height);
    };
    me.addChild(waveDisplay);

    function drawVisualization(ctx, W, H) {
        ctx.fillStyle = "#0d1320";
        ctx.fillRect(0, 0, W, H);
        if (!originalData || !instrument || W < 2 || H < 10) return;

        var STRIP_H = 20;
        var waveH   = H - STRIP_H;
        var mid     = Math.floor(waveH / 2);
        var maxAmp  = mid - 3;
        var procData = instrument.sample.data;

        // Per-pixel colored waveform
        var imgData = ctx.createImageData(W, waveH);
        var pix = imgData.data;

        for (var x = 0; x < W; x++) {
            var si0 = Math.floor((x / W) * dataLen);
            var si1 = Math.min(dataLen - 1, Math.floor(((x + 1) / W) * dataLen));

            var oMin = 1, oMax = -1, pMin = 1, pMax = -1;
            for (var s = si0; s <= si1; s++) {
                if (originalData[s] < oMin) oMin = originalData[s];
                if (originalData[s] > oMax) oMax = originalData[s];
                if (procData[s]     < pMin) pMin = procData[s];
                if (procData[s]     > pMax) pMax = procData[s];
            }

            var gr = grArray ? grArray[si0] : 1;
            // gr=0 (heavy filter) → electric blue   gr=1 (pass-through) → cyan-green
            var pr = Math.floor(20  + gr * 20);
            var pg = Math.floor(110 + gr * 130);
            var pb = Math.floor(210 - gr * 90);

            // Original waveform — dim gray-blue
            var oTop = Math.max(0, Math.min(waveH - 1, mid - Math.floor(oMax * maxAmp)));
            var oBot = Math.max(0, Math.min(waveH - 1, mid - Math.floor(oMin * maxAmp)));
            for (var y = oTop; y <= oBot; y++) {
                var idx = (y * W + x) * 4;
                pix[idx] = 50; pix[idx+1] = 55; pix[idx+2] = 70; pix[idx+3] = 170;
            }

            // Processed waveform — colored by gain reduction
            var pTop = Math.max(0, Math.min(waveH - 1, mid - Math.floor(pMax * maxAmp)));
            var pBot = Math.max(0, Math.min(waveH - 1, mid - Math.floor(pMin * maxAmp)));
            for (var y = pTop; y <= pBot; y++) {
                var idx = (y * W + x) * 4;
                pix[idx] = pr; pix[idx+1] = pg; pix[idx+2] = pb; pix[idx+3] = 255;
            }
        }
        ctx.putImageData(imgData, 0, 0);

        // Centre line
        ctx.strokeStyle = "rgba(255,255,255,0.07)";
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(0, mid); ctx.lineTo(W, mid); ctx.stroke();

        // Threshold amplitude lines (gold dashed)
        var threshNorm = Math.min(1, getParam("threshold") / 127);
        var threshY    = mid - Math.floor(threshNorm * maxAmp);
        ctx.strokeStyle = "rgba(255, 200, 60, 0.75)";
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(0, threshY);         ctx.lineTo(W, threshY);
        ctx.moveTo(0, waveH - threshY); ctx.lineTo(W, waveH - threshY);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = "rgba(255, 200, 60, 0.7)";
        ctx.font = "8px sans-serif";
        ctx.fillText("threshold", 4, threshY - 3);

        // Envelope curves (orange)
        if (envArray) {
            ctx.strokeStyle = "rgba(255, 140, 50, 0.80)";
            ctx.lineWidth = 1;
            ctx.beginPath();
            for (var x = 0; x < W; x++) {
                var si = Math.floor((x / W) * dataLen);
                var eY = mid - Math.floor(Math.min(1, envArray[si]) * maxAmp);
                if (x === 0) ctx.moveTo(x, eY); else ctx.lineTo(x, eY);
            }
            ctx.stroke();
            ctx.beginPath();
            for (var x = 0; x < W; x++) {
                var si = Math.floor((x / W) * dataLen);
                var eY = mid + Math.floor(Math.min(1, envArray[si]) * maxAmp);
                if (x === 0) ctx.moveTo(x, eY); else ctx.lineTo(x, eY);
            }
            ctx.stroke();
        }

        // Gain-reduction strip
        var stripY = waveH;
        ctx.fillStyle = "#090d18";
        ctx.fillRect(0, stripY, W, STRIP_H);
        if (grArray) {
            for (var x = 0; x < W; x++) {
                var si  = Math.floor((x / W) * dataLen);
                var gr2 = grArray[si];
                var rr = Math.floor(80  * (1 - gr2) + 10  * gr2);
                var gg = Math.floor(20  * (1 - gr2) + 210 * gr2);
                var bb = Math.floor(180 * (1 - gr2) + 120 * gr2);
                ctx.fillStyle = "rgb(" + rr + "," + gg + "," + bb + ")";
                ctx.fillRect(x, stripY + 3, 1, STRIP_H - 6);
            }
        }
        ctx.fillStyle = "rgba(255,255,255,0.30)";
        ctx.font = "7px sans-serif";
        ctx.fillText("FILTER GAIN", 3, stripY + STRIP_H - 3);
    }

    // ── Knob overlay panel ────────────────────────────────────────────────────

    var KNOB_SPACE = 70;   // px between knob left edges
    var KNOB_COLS  = 3;
    var PANEL_PAD  = 8;

    var knobPanelBg = new Scale9Panel(0, 0, 10, 10, Assets.panelDarkScale9);
    knobPanelBg.ignoreEvents = true;
    knobPanelBg.zIndex = 2;
    me.addChild(knobPanelBg);

    function makeKnobWithLabels(paramName, unit) {
        var knob = new Knob();
        knob.label =  paramName;
        knob.zIndex = 3;
        me.addChild(knob);

        var valLabel = new Label(0, 0, 20, 20);
        valLabel.font = UI.font.small;
        valLabel.textAlign = "center";
        valLabel.zIndex = 3;
        me.addChild(valLabel);

        return { knob: knob, valLabel: valLabel, unit: unit };
    }

    var kThreshold = makeKnobWithLabels("threshold", " LSB");
    var kRelease   = makeKnobWithLabels("release",   "ms");
    var kReduction = makeKnobWithLabels("reduction", "%");

    var knobDefs = [
        { ctrl: kThreshold, toParam: knobToThreshold, toKnob: thresholdToKnob,
          key: "threshold" },
        { ctrl: kRelease,   toParam: knobToRelease,   toKnob: releaseToKnob,
          key: "release" },
        { ctrl: kReduction, toParam: knobToReduction, toKnob: reductionToKnob,
          key: "reduction" }
    ];

    knobDefs.forEach(function(def) {
        def.ctrl.knob.onChange = function(knobVal) {
            var param = def.toParam(knobVal);
            setParam(def.key, param);
            setProps(def.ctrl.valLabel, { label: param + def.ctrl.unit });
            schedulePreview();
        };
    });

    function syncKnobsToParams() {
        knobDefs.forEach(function(def) {
            var val = getParam(def.key);
            def.ctrl.knob.value = def.toKnob(val);
            setProps(def.ctrl.valLabel, { label: val + def.ctrl.unit });
        });
    }

    // ── Preview ───────────────────────────────────────────────────────────────

    var previewTimer = null;

    function schedulePreview() {
        if (previewTimer) clearTimeout(previewTimer);
        previewTimer = setTimeout(applyPreview, 30);
    }

    function applyPreview() {
        previewTimer = null;
        if (!instrument || !originalData) return;

        var is8bit     = currentBits === 8;
        var sampleData = instrument.sample.data;
        for (var i = 0; i < dataLen; i++) sampleData[i] = originalData[i];

        var sr     = instrument.sample.sampleRate || 22050;
        var params = savedParams[currentBits];

        // For 8-bit samples: work entirely in 8-bit domain
        if (is8bit) AudioProcessing.quantize8bit(sampleData);

        var viz = AudioProcessing.computeData(sampleData, sr, params);
        envArray = viz.envelope;
        grArray  = viz.gainReduction;

        AudioProcessing.hissReduction(sampleData, sr, params);

        if (is8bit) AudioProcessing.quantize8bit(sampleData);
        markSampleDataChanged(instrument.sample);

        waveDisplay.needsRendering = true;
        me.refresh();
        if (me.onPreviewUpdate) me.onPreviewUpdate();
    }

    // ── Save / Cancel ─────────────────────────────────────────────────────────

    function saveResult() {
        if (!instrument || !originalData) return;

        var editAction = StateManager.createSampleUndo(SELECTION.REPLACE, 0, dataLen);
        editAction.name   = "Hiss Reduction";
        editAction.data   = Array.from(originalData);
        editAction.dataTo = Array.from(instrument.sample.data);
        StateManager.registerEdit(editAction);

        me.hide();
        if (me.onClose) me.onClose();
        EventBus.trigger(EVENT.instrumentChange, Tracker.getCurrentInstrumentIndex());
    }

    function cancelResult() {
        if (instrument && originalData) {
            var sampleData = instrument.sample.data;
            for (var i = 0; i < dataLen; i++) sampleData[i] = originalData[i];
            markSampleDataChanged(instrument.sample);
            EventBus.trigger(EVENT.instrumentChange, Tracker.getCurrentInstrumentIndex());
        }
        me.hide();
        if (me.onClose) me.onClose();
    }

    // ── Open ──────────────────────────────────────────────────────────────────

    me.open = function(instr) {
        instrument = instr;
        if (!instr || !instr.sample || !instr.sample.data || !instr.sample.data.length) {
            me.hide();
            return;
        }
        dataLen      = instr.sample.data.length;
        originalData = new Float32Array(instr.sample.data);
        currentBits  = instr.sample.bits === 8 ? 8 : 16;
        envArray     = null;
        grArray      = null;

        syncKnobsToParams();
        updateTitleLabel();

        me.show();
        me.onResize();
        applyPreview();
    };

    // ── Layout ────────────────────────────────────────────────────────────────

    me.onResize = function() {
        if (!me.isVisible()) return;

        var mH = me.menuHeight || 0;
        var W  = me.width;
        var H  = me.height;

        // ── Menu bar ──────────────────────────────────────────────────────────
        var btnW = 65, btnGap = 3;
        var cancelLeft = W - btnW - 4;
        var saveLeft   = cancelLeft - btnGap - btnW;

        setProps(titleLabel, {
            left: 6, top: 5,
            width: Math.max(0, saveLeft - 12),
            height: mH - 6,
            font: UI.font.small
        });
        setProps(saveButton,   { left: saveLeft,   top: 0, width: btnW, height: mH });
        setProps(cancelButton, { left: cancelLeft, top: 0, width: btnW, height: mH });

        // ── Waveform display ──────────────────────────────────────────────────
        waveDisplay.setPosition(0, mH);
        waveDisplay.setSize(Math.max(1, W), Math.max(1, H - mH));
        waveDisplay.needsRendering = true;

        // ── Knob panel geometry ───────────────────────────────────────────────
        // Measure knob natural size from the first knob
        var knobW  = kThreshold.knob.width;
        var knobH  = kThreshold.knob.height;
        var valLabelH = 14;
        var panelW = PANEL_PAD + KNOB_COLS * KNOB_SPACE + PANEL_PAD;
        var panelH = PANEL_PAD + knobH + valLabelH + PANEL_PAD;
        var panelLeft = 6;
        var panelTop  = mH + 6;

        setProps(knobPanelBg, {
            left: panelLeft, top: panelTop,
            width: panelW,   height: panelH
        });

        knobDefs.forEach(function(def, i) {
            var kLeft = panelLeft + PANEL_PAD + i * KNOB_SPACE + Math.floor((KNOB_SPACE - knobW) / 2);
            var kTop  = panelTop + PANEL_PAD;

            setProps(def.ctrl.knob, {
                left: kLeft, top: kTop
            });
            setProps(def.ctrl.valLabel, {
                left:   panelLeft + PANEL_PAD + i * KNOB_SPACE,
                top:    panelTop + PANEL_PAD + knobH + 1,
                width:  KNOB_SPACE,
                height: valLabelH,
                font:   UI.font.small,
                textAlign: "center"
            });
        });
    };

    return me;
};

export default HissReductionPanel;
