import Panel from "../../src/ui/components/panel.js";
import UIElement from "../../src/ui/components/element.js";
import Scale9Panel from "../../src/ui/components/scale9.js";
import Label from "../../src/ui/components/label.js";
import Button from "../../src/ui/components/button.js";
import Checkbox from "../../src/ui/components/checkbox.js";
import Assets from "../../src/ui/assets.js";
import Font from "../../src/ui/font.js";
import Input from "../../src/ui/input.js";
import Audio from "../../src/audio.js";
import Tracker, {FTNotes, periodNoteTable} from "../../src/tracker.js";
import UI from "../../src/ui/ui.js";

export default class ResamplePanel extends Panel {
    constructor() {
        super(0, 0, 420, 190);
        this.hide();
        this.overlay = new UIElement(0, 0, 420, 190);
        this.overlay.ignoreEvents = true;
        this.overlay.render = function(internal) {
            if (!this.isVisible()) return;
            this.clearCanvas();
            this.ctx.fillStyle = "rgba(0, 0, 0, 0.6)";
            this.ctx.fillRect(0, 0, this.width, this.height);
            this.needsRendering = false;
            if (internal) return this.canvas;
            this.parentCtx.drawImage(this.canvas, this.left, this.top, this.width, this.height);
        };
        this.addChild(this.overlay);
        this.background = new Scale9Panel(0, 0, 420, 190, Assets.panelMainScale9);
        this.background.ignoreEvents = true;
        this.addChild(this.background);

        this.title = new Label(12, 7, 396, 16); this.title.label = "RESAMPLE"; this.title.font = Font.small; this.addChild(this.title);
        this.captionLine = new UIElement(10, 25, 400, 1);
        this.captionLine.ignoreEvents = true;
        this.captionLine.render = function(internal) {
            if (!this.isVisible()) return;
            this.clearCanvas();
            this.ctx.fillStyle = "rgba(255,255,255,0.45)";
            this.ctx.fillRect(0, 0, this.width, 1);
            this.needsRendering = false;
            if (internal) return this.canvas;
            this.parentCtx.drawImage(this.canvas, this.left, this.top, this.width, this.height);
        };
        this.addChild(this.captionLine);
        this.grid = [];
        this.sourceLabel = new Label(20, 51, 70, 18); this.sourceLabel.label = "SOURCE"; this.sourceLabel.font = Font.med; this.addChild(this.sourceLabel);
        this.targetLabel = new Label(20, 73, 70, 18); this.targetLabel.label = "TARGET"; this.targetLabel.font = Font.med; this.addChild(this.targetLabel);
        this.sourceNote = new Label(100, 51, 95, 18); this.sourceNote.font = Font.med; this.addChild(this.sourceNote);
        this.targetNote = new Label(100, 73, 95, 18); this.targetNote.font = Font.med; this.addChild(this.targetNote);
        this.sourceRateLabel = new Label(200, 51, 105, 18); this.sourceRateLabel.font = Font.med; this.addChild(this.sourceRateLabel);
        this.targetRateLabel = new Label(200, 73, 105, 18); this.targetRateLabel.font = Font.med; this.addChild(this.targetRateLabel);
        this.sourceSize = new Label(310, 51, 90, 18); this.sourceSize.font = Font.med; this.addChild(this.sourceSize);
        this.targetSize = new Label(310, 73, 90, 18); this.targetSize.font = Font.med; this.addChild(this.targetSize);
        this.hint = new Label(20, 101, 380, 20); this.hint.label = "PRESS A NOTE KEY TO SET TARGET NOTE"; this.hint.font = Font.small; this.addChild(this.hint);
        this.interpolate = new Checkbox(20, 151, 14, 14); this.addChild(this.interpolate);
        this.interpolateLabel = new Label(42, 148, 150, 20); this.interpolateLabel.label = "INTERPOLATE"; this.interpolateLabel.font = Font.med; this.addChild(this.interpolateLabel);
        this.interpolateLabel.onClick = () => this.interpolate.toggle();
        this.applyButton = Assets.generate("buttonLight"); this.applyButton.label = "Apply"; this.applyButton.setPosition(220, 150); this.applyButton.setSize(80, 26); this.addChild(this.applyButton);
        this.cancelButton = Assets.generate("buttonLight"); this.cancelButton.label = "Cancel"; this.cancelButton.setPosition(310, 150); this.cancelButton.setSize(80, 26); this.addChild(this.cancelButton);
        this.onClick = () => {
            const x = this.eventX, y = this.eventY;
            const left = Math.floor((this.width - 420) / 2), top = Math.floor((this.height - 190) / 2);
            if (x >= left + 20 && x <= left + 190 && y >= top + 140 && y <= top + 180) this.interpolate.toggle();
            else if (x >= left + 210 && x <= left + 305 && y >= top + 145 && y <= top + 185) this.applyButton.onClick();
            else if (x >= left + 300 && x <= left + 400 && y >= top + 145 && y <= top + 185) this.cancelButton.onClick();
        };
        this.targetIndex = 37;
		this.onKeyDown = (keyCode, event) => {
			event = event || {};
            const index = Input.getNoteIndexForKeyEvent(event);
            if (index >= 1 && index < 97) { this.targetIndex = index; this.updateTarget(); return true; }
            return false;
        };
    }
    modeNote(index) { return FTNotes[!Tracker.inFTMode() ? index + 24 : index]; }
    noteName(index) { const note = this.modeNote(index); if (!note) return "NOTE " + index; return !Tracker.inFTMode() && periodNoteTable[note.period] ? periodNoteTable[note.period].name : note.name; }
    targetPeriod() {
        // linear frequency table: getSampleRateForPeriod expects a linear period, not the Amiga one (see tracker.js playNote)
        if (Tracker.inFTMode() && Tracker.useLinearFrequency) return 7680 - (this.targetIndex - 1) * 64;
        const note = this.modeNote(this.targetIndex);
        return note ? note.period : 428;
    }
    updateTarget() { const period = this.targetPeriod(); const rate = Audio.getSampleRateForPeriod(period); this.targetNote.label = this.noteName(this.targetIndex); this.targetRateLabel.label = Math.round(rate) + " HZ"; this.targetSize.label = Math.round(this.sourceBytes * rate / this.sourceRate) + " B"; }
    open(sourceRate, apply, sampleName, sample) {
        const canvas = UI.getCanvas();
        this.setSize(canvas.width, canvas.height);
        this.overlay.setSize(canvas.width, canvas.height);
        this.setPosition(0, 0);
        const left = Math.floor((canvas.width - 420) / 2), top = Math.floor((canvas.height - 190) / 2);
        this.background.setPosition(left, top);
        this.captionLine.setPosition(left + 10, top + 25);
        [
            [this.title, 12, 7],
            ...this.grid.map(item => [item, item.left, item.top]),
            [this.sourceLabel, 20, 51],
            [this.targetLabel, 20, 73],
            [this.sourceNote, 100, 51],
            [this.targetNote, 100, 73],
            [this.sourceRateLabel, 200, 51],
            [this.targetRateLabel, 200, 73],
            [this.sourceSize, 310, 51],
            [this.targetSize, 310, 73],
            [this.hint, 20, 101],
            [this.interpolateLabel, 42, 148]
        ].forEach(([item, itemLeft, itemTop]) => item.setPosition(left + itemLeft, top + itemTop));
        this.interpolate.setPosition(left + 20, top + 151);
        this.applyButton.setPosition(left + 220, top + 150);
        this.cancelButton.setPosition(left + 310, top + 150);
        this.sourceRate = sourceRate || 8363; this.sourceBytes = (sample && sample.data ? sample.data.length : 0) * ((sample && sample.bits) === 16 ? 2 : 1); this.apply = apply; this.targetIndex = 37; this.title.label = "RESAMPLE " + (sampleName || "SAMPLE").toUpperCase(); this.sourceNote.label = "ORIGINAL"; this.sourceRateLabel.label = Math.round(this.sourceRate) + " HZ"; this.sourceSize.label = this.sourceBytes + " B"; this.updateTarget(); this.show(true, true); UI.setModalElement(this); Input.setFocusElement(this);
        this.applyButton.onClick = () => { apply(Audio.getSampleRateForPeriod(this.targetPeriod()), this.interpolate.checked); this.close(); };
        this.cancelButton.onClick = () => this.close();
    }
    close() { this.hide(); UI.removeModalElement(); if (this.onClose) this.onClose(); }
}
