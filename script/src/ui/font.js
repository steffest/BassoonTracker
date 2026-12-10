import BitmapFont from "./components/bitmapfont.js";

class FontRegistry {
    small;
    smallDark;
    med;
    big;
    ft;
    condensed;
    superCondensed;
    led;
    ledBig;
    dark;

    init(fontImage) {
        const fontSmallProperties = {
            image: fontImage,
            startX: 1,
            startY: 1,
            charWidth: 6,
            charHeight: 6,
            spaceWidth: 6,
            margin: 0,
            charsPerLine: 42,
            chars: "ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890.,-_#/&@$+^!",
            onlyUpperCase: true
        };

        this.small = new BitmapFont();
        this.small.generate(fontSmallProperties);
        this.small.generateColor("blue", "rgba(15,118,122,0.7)");
        this.small.generateColor("orange", "rgba(161, 82, 0,0.9)");
        this.small.generateColor("green", "rgba(80, 140, 0,0.9)");

        this.smallDark = new BitmapFont();
        fontSmallProperties.startY = 13;
        this.smallDark.generate(fontSmallProperties);

        this.med = new BitmapFont();
        this.med.generate({
            image: fontImage,
            startX: 1,
            startY: 110,
            charWidth: 8,
            charHeight: 8,
            spaceWidth: 8,
            margin: 1,
            charsPerLine: 26,
            lineSpacing: 1,
            chars: "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789↑↓-#:.!©_?;()=/+<>&[]{}\\*%$'\"`°,",
            onlyUpperCase: true
        });
        this.med.generateColor("green", "rgba(80, 140, 0,0.9)");
        this.med.generateColor("orange", "rgba(161, 82, 0,0.9)");

        this.big = new BitmapFont();
        this.big.generate({
            image: fontImage,
            startX: 1,
            startY: 27,
            charWidth: 11,
            charHeight: 11,
            spaceWidth: 11,
            margin: 1,
            charsPerLine: 20,
            lineSpacing: 3,
            chars: "ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890.,-_",
            onlyUpperCase: true
        });

        this.ft = new BitmapFont();
        this.ft.generate({
            image: fontImage,
            startX: 1,
            startY: 145,
            charHeight: 12,
            spaceWidth: 4,
            margin: 1,
            charsPerLine: [26, 26, 40],
            lineSpacing: 0,
            chars: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz1234567890#©_-&\"'()!.,?+=*$/\\;:[]{}",
            charWidth: "888888883888998888888899987777757735739777757578987777777777778868864553348767888435555",
            onlyUpperCase: false,
            debug: false
        });

        this.condensed = new BitmapFont();
        this.condensed.generate({
            image: fontImage,
            startX: 1,
            startY: 184,
            charHeight: 10,
            spaceWidth: 5,
            margin: 0,
            charsPerLine: [26, 26, 10],
            lineSpacing: 0,
            chars: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz",
            charWidth: "6666556625656666666666666655555455245365555454566555",
            onlyUpperCase: false
        });

        this.superCondensed = new BitmapFont();
        this.superCondensed.generate({
            image: fontImage,
            startX: 2,
            startY: 208,
            charHeight: 8,
            charWidth: 4,
            spaceWidth: 4,
            margin: 0,
            charsPerLine: [45],
            lineSpacing: 0,
            chars: "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_.-#+><↑↓",
            onlyUpperCase: true
        });
        this.superCondensed.generateColor("green", "rgba(80, 140, 0,0.9)");
        this.superCondensed.generateColor("orange", "rgba(161, 82, 0,0.9)");

        this.led = new BitmapFont();
        this.led.generate({
            image: fontImage,
            startX: 107,
            startY: 68,
            charWidth: 8,
            charHeight: 13,
            spaceWidth: 8,
            margin: 0,
            charsPerLine: 20,
            chars: " 0123456789-"
        });

        this.ledBig = new BitmapFont();
        this.ledBig.generate({
            image: fontImage,
            startX: 9,
            startY: 82,
            charWidth: 14,
            charHeight: 22,
            spaceWidth: 8,
            margin: 0,
            charsPerLine: 11,
            chars: " 0123456789"
        });

        this.dark = new BitmapFont();
        this.dark.generate({
            image: fontImage,
            startX: 1,
            startY: 216,
            charHeight: 9,
            spaceWidth: 5,
            margin: 0,
            charsPerLine: [40],
            lineSpacing: 0,
            chars: "ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890():-",
            charWidth: "7777667736768777877778887746666666664434",
            onlyUpperCase: true
        });
    }
}

const Font = new FontRegistry();

export default Font;

