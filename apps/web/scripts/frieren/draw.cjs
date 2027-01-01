// Frieren · travel dress. The centre figure in reference.png defines the
// coordinate system. The full figure and the portrait share the same ink.
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
const { initializeCanvas, writePsdBuffer } = require("ag-psd");
const full = process.argv[2] === "full";
if (!full && process.argv[2] !== "portrait") throw Error("Specify portrait or full");
const out = path.resolve(process.argv[3] ?? "redraw/" + process.argv[2]);
const size = full ? 3584 : 2048;
const viewBox = full ? "124 35 1140 1140" : "494 54 400 400";
const layers = [];
let defs = "", src = "";
const col = x => x === "-" ? "none" : x[0] === "@" ? "url(#" + x.slice(1) + ")" : "#" + x;
function grad(id, ...stops) {
  defs += '<linearGradient id="' + id + '" x2="0" y2="1">' + stops.map((c, i) =>
    '<stop stop-color="#' + c + '" offset="' + i / (stops.length - 1) + '"/>').join("") + '</linearGradient>';
}
function p(d, fill, stroke = "-", sw = 1.16, opacity = 1) {
  src += '<path d="' + d + '" fill="' + col(fill) + '" stroke="' + col(stroke) + '" stroke-width="' + sw + '" opacity="' + opacity + '"/>';
}
function line(d, stroke = ink, sw = .85, opacity = 1) { p(d, "-", stroke, sw, opacity); }
function dot(cx, cy, rx, ry, color, opacity = 1) {
  src += '<ellipse cx="' + cx + '" cy="' + cy + '" rx="' + rx + '" ry="' + ry + '" fill="' + col(color) + '" opacity="' + opacity + '"/>';
}
function group(transform, fn) { src += '<g transform="' + transform + '">'; fn(); src += '</g>'; }
const side = (d, draw) => group(d === 1 ? 'translate(0 0)' : 'translate(1388 0) scale(-1 1)', () => draw(d));
const pair = draw => { side(1, draw); side(-1, draw); };
function layer(name, draw) { draw(); layers.push({ name, src }); src = ""; }
function separate(name, draw) {
  for (const d of [1, -1]) layer(name + (d === 1 ? "-r" : "-l"), () => side(d, draw));
}
// Clip all internal lines and cast shadows to the moving silhouette.
let count = 0;
function shape(d, color, fn, stroke = ink, sw = .8) {
  const id = 'edge' + count++;
  defs += '<clipPath id="' + id + '"><path d="' + d + '"/></clipPath>';
  p(d, color);
  src += '<g clip-path="url(#' + id + ')">';
  fn(); src += '</g>'; line(d, stroke, sw);
}
const ink = "49383b", cloth = "45373b", hairInk = "473d51", shade = "bbb1c4";
grad("pearl", "f8f6f2", "f4f2f1", "e7e5e9");
grad("steel", "d1d0e1", "b7b6ca", "9d9bb7");
grad("gold", "ead29a", "d8bb77", "f2d491", "cba468");
grad("silver", "ded5e2", "ebe6f1", "d7cedf", "ddd6e5", "d3cbdc");
grad("face", "f2d7ce", "f8e6df", "f7e4dc", "f6e3db");
grad("ruby", "871d38", "ed4359", "b61936", "68162a");
grad("iris", "232329", "2e3e37", "44694f", "74a578", "c3db9e");
grad("boots", "9f8163", "81634b", "6a503d");
grad("tights", "24232f", "393945", "31313f", "2c2c39");
grad("mouth", "442032", "6e3743", "9e5f60");

layer("back hair", () => {
  shape("M694 84 C640 79 620 117 618 167 Q618 214 650 223 Q647 218 647 211 Q656 228 678 226 L713 226 Q736 223 741 211 L739 221 Q773 206 769 161 C768 109 739 82 694 84Z", "@steel", () => {
    pair(() => p("M625 129 Q610 208 665 226 L659 128", "8f8ca8"));
  }, hairInk);
});
if (full) {
  layer("bottomwear", () => pair(() => {
    shape("M592 647 L692 655 Q694 725 687 774 Q682 827 673 869 C673 892 673 923 666 948 L653 1034 L588 1031 Q582 954 590 893 Q593 879 590 862 L589 788 Q584 695 592 647Z", "@tights", () => {
      p("M589 789 Q588 725 621 730 L694 734 L698 643 H581Z", "1e1e29");
      p("M604 746 C598 822 611 866 602 915 Q596 950 610 1029 H586 V743", "504f61", "-", 0, .31);
      p("M654 846 Q666 828 677 779 L669 877 Q668 907 648 949 Q660 868 654 846", "20202c", "-", 0, .55);
    }, cloth, 1.45);
  }));
  layer("footwear", () => pair(() => {
    const boot = "M567 907 Q610 910 671 921 Q663 975 662 1025 L666 1061 L665 1093 Q650 1115 625 1120 Q588 1126 568 1108 C560 1098 563 1078 570 1058 Q579 1029 576 1004 L567 940Z";
    shape(boot, "@boots", () => {
      p("M565 925 L677 923 L669 957 Q658 967 652 1019 Q648 1046 661 1060 L661 1083 Q644 1107 631 1103 C646 1080 640 1054 642 1031 Q633 994 641 952 L567 943Z", "4c392e");
      p("M562 1086 Q580 1117 626 1112 Q651 1109 669 1086 L667 1128 L560 1126Z", "45342c");
      line("M564 1093 Q578 1113 615 1112 Q650 1113 666 1086 M578 1003 Q618 994 644 1005 M578 1029 Q611 1016 636 1023 M573 1045 Q605 1040 621 1046", cloth, 1.1);
      p("M573 1078 Q581 1050 611 1055 Q586 1057 573 1078 M583 957 Q588 980 585 995 L581 961", "c4a57d");
      line("M634 1004 Q642 982 638 967 M626 1044 Q644 1042 653 1053", ink, .88);
    }, cloth, 1.6);
    p("M558 870 Q564 863 573 867 Q620 876 667 889 Q675 891 676 899 L672 943 Q641 956 560 929Z", "@boots", cloth, 1.6);
    p("M559 871 Q606 898 675 897 L676 916 Q609 918 560 891Z", "634a38", cloth, 1.3);
    p("M657 896 L674 897 L672 942 L659 946Z", "544130");
    p("M584 883 Q582 869 595 868 Q605 868 605 878 L605 934 Q597 944 586 936Z", "9d7b58", cloth, 1.42);
    line("M587 884 V930 M602 877 V930", "c7a67d", .92);
    line("M561 875 Q572 880 582 882 M607 892 Q641 899 668 899", "b18c67", .88);
  }));
}

layer("neck", () => {
  // The back rim sits behind the neck. Let the collar cover the bottom
  // edge of the skin even at the largest tilt.
  p("M661 253 Q663 241 693 243 Q727 241 728 252 L726 272 H662Z", "@gold", ink, 1.06);
  p("M663 249 C672 241 711 241 724 247 Q736 262 695 264 Q655 264 663 249Z", "42383c", ink, .94);
  p("M672 206 L716 206 L718 265 L723 273 H666 L670 265Z", "@face", ink, .84);
  p("M671 224 L716 223 L717 247 Q707 257 694 262 Q680 255 670.8 247Z", "d9bcae");
});

separate("handwear", () => {
  if (full) {
    p("M531 618 Q530 646 521 674 L511 722 Q511 732 516 724 L526 700 L523 728 Q524 738 529 730 L534 713 Q532 735 539 728 L545 710 Q544 728 549 721 L558 688 L560 666 L566 684 Q571 691 574 684 L569 655 L565 626Z", "@face", ink, 1.35);
    p("M522 659 Q535 643 566 666 L572 615 L526 608 M535 709 L541 686 L539 711 M545 704 L551 681 L550 701", "dcb8a5");
    line("M526 700 L532 682 M534 713 L540 684 M545 710 L550 684 M560 666 L556 652 M558 667 Q546 664 542 656 M533 685 L538 674", ink, .84);
  }
  const sleeve = "M571 379 Q561 419 552 472 C544 516 525 541 523 580 L517 631 Q536 642 589 642 Q602 613 599 567 L635 425 L632 356Z";
  shape(sleeve, "@pearl", () => {
    p("M551 407 L622 442 L603 596 Q577 592 568 557 Q578 510 572 457 L547 479Z", "b8b9c9");
    line("M543 561 Q544 517 554 505 M556 466 Q562 481 565 486 M573 566 C568 545 574 522 575 516", cloth, .83);
    p("M510 563 Q539 581 604 572 L607 647 L502 647Z", "@gold", cloth, 1.4);
    p("M509 581 Q545 596 605 590 L606 599 Q546 606 509 591Z", "fdf9ec", ink, 1.17);
    p("M588 578 L601 574 L599 642 L579 642Z", "a88850");
  }, cloth, 1.48);
  p("M575 575 Q578 565 585 565 Q594 565 594 578 L593 645 Q589 662 576 650 Q570 647 571 641Z", "@gold", ink, 1.55);
  line("M578 590 L575 643 Q579 653 589 647 M591 590 L590 642", ink, .79);
  dot(584.5, 576.4, 6.3, 7.2, ink); dot(584.5, 576.4, 4.6, 5.8, "b78142"); dot(584.5, 576.4, 3.4, 5, "@ruby");
  dot(583.5, 574.4, 1, 1.7, "ffe2c2");
});

layer("topwear", () => {
  const dress = "M656 267 Q618 280 603 339 L625 451 C616 519 573 617 551 704 Q609 728 694 726 Q779 728 837 704 C815 617 772 519 763 451 L785 339 Q770 280 732 267Z";
  shape(dress, "@pearl", () => {
    pair(() => {
      p("M608 449 L679 476 Q667 492 676 547 L662 493 L635 478 L592 661 L565 690Z", "babbcd");
      p("M682 481 L693 542 L692 483 M653 458 L636 533 L655 485Z", "c3c3cf");
      line("M664 486 L675 542 M650 488 Q643 507 643 523 M600 590 Q584 634 580 674", cloth, .97);
    });
    p("M545 681 Q578 700 694 699 Q810 700 843 681 V741 H545Z", "@gold", ink, 1.55);
    line("M582 709 Q636 715 694 714 Q753 715 806 709", cloth, 1.3);
    p("M565 686 L581 692 L573 716 L558 711 M805 694 L813 691 L824 713 L811 719", "ab8b4d");
    p("M600 268 H789 V445 H600Z", "f7f5f1");
    for (let y = 297; y < 440; y += 38)
      p("M595 " + y + " q99 8 198 0 v20 q-98 7 -198 0Z", "343236", ink, 1.1);
    p("M598 439 Q694 450 790 439 L790 464 Q702 481 598 464Z", "373743", ink, 1.55);
    line("M619 445 Q690 452 767 445 M622 461 Q690 471 765 461", "64616a", 1.5);
    dot(685, 458, 2, 1.7, ink); dot(685, 458, 1.1, .97, "ecd3a2");
  }, cloth, 1.55);
});
layer("shirt", () => pair(() => {
  const mantle = "M693.9 280 C665 259 624 269 600 294 C580 313 563 383 532 451 Q544 463 568 465 Q584 463 600 468 Q632 474 669 479 Q679 481 680 473 Q681 365 693.9 280Z";
  shape(mantle, "@gold", () => {
    p("M687 276 C676 323 670 392 670 466 Q638 463 599 457 Q585 453 569 455 Q548 450 532 442 L531 262Z", "efcf89", cloth, 1.18);
    p("M681 279 Q662 361 662 456 Q633 454 599 447 Q579 443 570 445 Q548 441 531 429 L527 251 L681 254Z", "@pearl", cloth, 1.39);
    p("M557 407 L570 383 L582 342 L570 431 L582 421 L568 458 L550 449Z", "bcbfce");
    p("M639 267 L661 277 Q667 342 654 435 Q647 435 634 397 L616 347 L610 390 Q594 323 595 289Z", "c6c6d6");
    p("M552 439 L571 445 L563 464 L545 459Z", "b89759");
    line("M570 446 Q577 412 582 377 M599 305 Q599 325 598 333 M583 450 Q631 454 660 457 M565 463 Q589 451 619 462", ink, .8);
    line("M663 283 Q641 302 647 331 M620 416 Q614 395 619 365", "aca8bf", .83);
  }, cloth, 1.25);
  // Gold shoulder tab with a garnet fastener.
  p("M603 290 Q589 308 581 342 L571 385 Q571 394 579 390 L606 308Z", "@gold", ink, 1.08);
  p("M576 383 L581 364 Q589 365 585 377 L581 386Z", "7f562c", ink, .75);
  dot(580, 377, 2.9, 5.65, "@ruby"); dot(579.8, 375, .95, 1.75, "ffdcb5");
}));
layer("lapels", () => {
  p("M661 250 C666 261 719 261 728 250 L728 272 Q731 280 720 284 Q696 293 668 284 Q659 281 661 250Z", "@gold", ink, 1.1);
  p("M667 258 C683 264 716 264 726 255 L725 272 C722 280 685 287 668 278Z", "@pearl", ink, 1.02);
  p("M668 259 Q689 268 725 256 L725 260 Q686 272 668 267Z", "d5cfd6");
  p("M660.7 250 Q662 253 666 254 Q669 266 667 283 L661 280Z", "e1c77d", ink, 1);
  dot(677, 270.4, 5.8, 6.6, ink); dot(677, 270.4, 4.6, 5.65, "f9dd97");
  dot(677, 270.4, 3.89, 4.8, "58192c"); dot(677.2, 270.2, 2.8, 3.8, "@ruby");
  dot(675.9, 268.8, .86, 1.45, "fff2d4");
  line("M670 281 Q690 288 714 282", "fff1b8", .8);
});


// Twin tails travel behind the ears and in front of the cape. The upper
// attachment overlaps the crown even at the limits of the turning pose.
// PSD2Live classifies "side hair" as unknown. These shoulder-length
// locks need the independent front-hair followers, like the fringe.
for (const d of [1, -1]) layer("front hair", () => side(d, () => {
  const tail = "M652 110 Q636 80 627 82 C611 82 602 105 604 145 Q593 243 593 267 Q593 279 604 295 Q616 333 614 389 Q616 425 629 442 Q620 421 623 389 C627 416 637 433 645 447 Q639 415 644 390 Q648 409 649 426 Q657 394 651 347 Q650 303 641 267 C632 214 636 131 652 110Z";
  shape(tail, "@silver", () => {
    p("M629 80 Q613 110 618 143 C618 214 624 261 630 283 Q647 352 642 408 L650 438 L667 359 L638 148 L658 90 M608 182 Q599 243 601 282 Q593 271 592 250Z", shade);
    p("M607 261 Q606 284 616 307 C624 340 621 385 628 405 Q623 397 623 386 L621 415 L610 416 L609 337Z", "c5c3d7");
    p("M608 172 Q615 196 631 203 L635 238 L624 210 Q598 190 608 172 M622 175 Q617 197 622 245 Q622 261 628 276 L620 205Z", "9e9ab8");
    p("M613 163 Q614 133 618 120 L618 137 L621 117 Q619 157 616 164 L616 150Z M604 222 L608 190 L606 239 L603 250 M625 301 Q635 335 633 378 L626 330 L630 353Z", "ffffff", "-", 0, .75);
    line("M611 134 Q605 243 613 269 Q628 317 623 385 M626 83 Q608 93 608 143 M644 393 Q646 347 640 308 M597 263 Q598 277 603 290 M625 281 Q615 257 616 231", hairInk, .85);
    line("M643 424 Q637 402 642 372 M609 181 Q610 198 613 207 M605 235 Q603 253 606 268", "77748e", .51);
    line("M633 86 Q615 81 609 118 M646 100 Q620 89 618 143 M605 198 Q593 269 609 294 M638 281 Q648 317 647 356 M626 413 Q638 440 645 447", hairInk, .56);
  }, hairInk, .82);
  p("M622 85 Q626 77 634 81 Q643 84 649 98 L638 100 Q631 83 622 85Z", "c5c3d8", hairInk, .75);
  line("M627 82 Q635 84 640 93", hairInk, .6);
}));
separate("ears", () => {
  shape("M648 169 C630 156 613 165 592 163 Q580 163 564 157 Q558 158 564 163 C576 174 601 192 618 198 Q627 204 638 195 Q645 188 648 169Z", "@face", () => {
    p("M575 164 Q587 175 609 181 Q617 182 617 191 L625 195 L633 186 L634 167 Q605 170 575 164Z", "d5b59f");
    p("M601 169 Q609 175 605 182 L618 186 L619 170Z", "bd9685");
    p("M611 186 Q609 177 615 175 Q606 185 624 188 L622 195Z", "ffebd8");
    line("M572 163 Q600 171 628 168 M576 166 L588 174 M595 168 Q603 171 601 177 M612 169 Q601 183 616 187 M621 175 Q615 179 617 183 M605 190 Q616 196 622 195", ink, .96);
    line("M575 166 Q591 169 606 170", "fff7ec", 1);
  }, ink, .79);
  dot(623.8, 195.6, 4.32, 3.6, ink); dot(623.8, 195.8, 3.45, 2.72, "@gold");
  dot(622.2, 194.5, 1.3, .87, "ffffea");
});
// The ruby swings independently of the ear. Two tiny gold links meet at
// the stud. Layer names remain compatible with the PSD2Live ear deformer.
separate("ears", () => {
  line("M624 197 Q626 198 625 203", ink, 1.3);
  p("M625 201 Q623 208 622.1 217 Q621.8 224 625 224 Q628.3 224 627.9 217 Q627 208 625 201Z", "@ruby", ink, .9);
  p("M625 207 Q622.1 220 624.3 222 L625 216Z", "ff958a");
  dot(624, 215, .72, 1.77, "ffe7d1");
  dot(626.8, 219, .48, 1.02, "fba286");
});
layer("face", () => {
  shape("M694 103 C648 102 631 132 636 174 L644 197 Q648 217 660 228 Q670 236.8 689.3 247 Q694 249.2 698.7 247 Q718 236.8 728 228 Q740 217 744 197 L752 174 C757 132 740 102 694 103Z", "@face", () => {
    p("M630 174 Q639 159 650 165 Q670 163 694 131 Q716 161 745 165 L756 190 V92 H626Z", "efd8c8");
    pair(() => {
      p("M642 162 Q646 200 654 222 L635 190Z", "e0bba9");
      p("M649 205 Q655 226 680 240 L659 231 L640 210Z", "e7bdaa", "-", 0, .48);
    });
  }, "624841", .73);
});
layer("nose", () => {
  p("M694.7 194.4 C696.1 194 699.1 198.2 699 200.5 Q698.3 203.4 695.9 204.1 Q694.4 203.5 694.7 194.4Z", "d9bcae");
  p("M694.9 194.8 Q693.9 196.7 694.5 202.1 Q693.5 198.8 694.9 194.8 M696 204.1 L697.3 203.6 L697 204.1Z", "5b4443");
  dot(691.6, 203.3, .58, .29, "523b3e");
});
layer("mouth", () => group("translate(694 221) scale(.89 .93) translate(-694 -222)", () => {
  p("M684.6 222 Q687 217.3 694 216.7 Q701 217.1 703.4 222 Q701.3 230.1 694 230.7 Q686.5 230.2 684.6 222Z", "@mouth", "321923", 1.23);
  p("M686.4 224.6 Q695 219.4 701.7 224.1 Q699.4 229.4 694 229.7 Q689.2 229.4 686.4 224.6Z", "d28683");
  p("M688 225.1 Q691 222 698.6 224.7 Q695 226 693.2 225.9Z", "f7aa9f");
  p("M686.5 220.8 Q693.8 214.9 701.3 220.4 Q695 219.4 686.5 220.8Z", "fffaf4");
}));
for (const d of [1, -1]) {
  const eye = (name, fn) => layer(name + (d === 1 ? "-r" : "-l"), () => side(d, fn));
  // The second reference has a softly hooded lid. At matching pupil
  // distance the visible aperture is 9 units high, not the whole iris.
  eye("eyebrow", () => {
    p("M655.2 154.8 Q663.5 149.5 673 152.6 Q678.7 154.9 681.2 157.6 Q676 156.6 670.4 158.4 Q662.9 160.9 655.2 154.8Z", "dcd5de", "514755", .55);
    line("M657.2 154.9 Q665 152.1 672.3 153.5", "fffaf1", .62);
    p("M649 172 Q663 163.7 672 165.8 Q676.7 166.6 679.5 172.2 Q674.3 166.1 669.3 166.1 Q662 165.8 649 172Z", "8e665a");
    line("M650 171.7 Q670.3 160.8 677.3 169.1", "694a47", .33);
  });
  eye("eyewhite", () => {
    p("M649.3 180.8 C656 177.3 672.5 175.5 678.7 181.7 Q678.4 186.6 666.7 187 Q654.6 187.6 649.3 180.8Z", "fff9f4");
    p("M649 180.6 Q660 174.2 674 178.1 L678.8 181.7 Q659.8 178.5 652.7 184.3Z", "d8cdd1");
    p("M651.3 182.6 Q653.7 185.8 656.4 186 Q654.7 185.8 654.1 186.5 L654 185.6 Q652.3 184.8 651.3 182.6 M672.6 186.5 L671.6 188 L671.5 186.5 M661.1 186.5 L660.3 188.4 L659.9 186.3 M676 185.3 L676.8 186.6 L675.1 185.8Z", "38252a");
    line("M657.3 186.3 Q665 187.6 673 186.2", "563937", .43);
  });
  eye("irides", () => {
    dot(665.55, 181.1, 7.68, 7.43, "2b2229");
    dot(665.55, 181.4, 6.63, 6.64, "@iris");
    p("M659 180 Q659.8 183.5 662 185.5 Q659.6 184.3 659 180 M671.9 178.8 Q673 182.1 669.1 185.3 Q671.2 182.1 671.9 178.8Z", "304b3f");
    dot(665.6, 184.5, 4.08, 2.32, "a9c895", .9);
    dot(665.6, 185.34, 2.82, 1.75, "f4efc4", .91);
    dot(665.6, 181.1, 1.84, 1.99, "271a20");
    dot(669.6, 183.9, .82, .45, "fff9ef");
    dot(661.1, 184.5, .32, .34, "fffdf3");
  });
  eye("eyelash", () => {
    p("M639.7 178.4 Q645.6 179.6 650.1 178.4 C656.1 176.7 668.3 175.3 674.1 177.9 L680.9 182.5 Q676.2 180.3 672.1 179.6 C666.2 178.4 657.9 179 651.3 181.4 Q651.7 183.4 654.2 185.8 Q651.4 184.7 648.6 181.3Z", "261e23");
    p("M646.7 176.2 Q649.2 177.6 653.6 177.8 L651.5 179.3 Q649.1 178.7 646.7 176.2 M654.4 174.7 Q655.2 176.5 658.1 177.5 L655.8 178.6Z M662.8 174.5 Q663.5 176.4 665.8 177.1 L663 177.4Z M671.4 177.3 L672.1 175.3 L672.8 177.9 M674.3 177.9 L678.5 178.8 L676.5 179.2Z", "251e24");
    p("M648.6 176.6 Q665.8 171.2 677.9 176.8 Q666.4 172.3 648.6 176.6Z", "654d50");
    line("M649.9 179.1 Q658.2 176.7 666.6 177.4", "594243", .36);
  });
}

// Short centre part and two tapering temple locks.
layer("front hair", () => {
  const crown = "M623 164 Q620 126 649 99 Q662 84 690 83 Q726 81 743 104 Q765 126 765 170 Q738 167 720 155 Q706 146 693.1 123.3 Q682.5 144 663.5 157 Q649 165 623 164Z";
  shape(crown, "@silver", () => {
    p("M616 127 Q647 122 655 105 Q641 125 640 153 L626 183 M742 107 Q751 136 748 155 L765 165 L762 117Z", shade);
    p("M648 117 L655 108 L653 116 L663 108 L655 122 L658 112 L652 122 L653 114Z M715 106 L725 117 L724 112 L731 121 L729 114 L738 121 L731 108 L729 113 L719 105 L723 115Z", "ffffff", "-", 0, .55);
    p("M657 157 Q670 150 684 130 Q677 152 663 161 M706 139 Q716 153 740 160 Q723 161 706 139", "c5c2d8");
    p("M639 121 L643 107 L657 98 L651 107 L666 97 L662 107 L666 104 L657 117 L655 112 L642 122 L644 117Z M711 101 L724 109 L721 102 L741 115 L743 121 L730 117 L729 121 L721 112 L720 115Z", "fffeff", "-", 0, .77);
    line("M693.8 122 Q701 146 729 155 M695 121 Q700 132 713 141 M687 132 Q677 145 673 148 M637 123 Q646 102 674 93 M657 99 Q676 84 691 91 M696 91 Q715 85 737 111 M699 86 Q726 92 735 110 M668 101 Q655 111 650 130 M706 101 Q732 120 736 146", hairInk, .48);
    p("M641 131 Q652 97 676 94 Q652 101 641 131 M693 121 L691.7 126 L694 129Z", hairInk);
  }, hairInk, .79);
});
for (const d of [1, -1]) layer("front hair", () => side(d, () => {
  const lock = "M664 94 C642 102 623 130 626 166 C625 188 636 207 660 219 Q645 205 642 195 Q645 199 648 201 C640 186 640 172 642 151 Q646 110 672 96Z";
  shape(lock, "@silver", () => {
    p("M632 144 Q627 194 648 213 L633 208 L620 180 L624 146 M642 136 Q634 173 640 188 L648 201 L642 158 L646 134Z", shade);
    p("M629 148 L633 130 L633 139 L640 123 L637 147 L634 145 L631 154 L631 145Z", "ffffff", "-", 0, .77);
    line("M632 175 Q631 197 648 212 M636 139 Q637 124 647 110 M639.8 144 L642 133", hairInk, .65);
  }, hairInk, .6);
  // The short stroke at the root is buried in the part, not a loose strand.
  p("M655 96 Q668 89 683 92 L671 99 L656 105 L647 109Z", "e2dae7");
  line("M642 114 Q656 95 677 94", hairInk, .55);
}));


// Rasterisation follows the same layer bounds and offsets as the Kurisu
// exporter. No flattened reference pixels enter the rig.
initializeCanvas(() => { throw Error("raster only"); },
  (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }));
const w = size, h = size, folder = out;
async function render() {
  fs.mkdirSync(folder, { recursive: true });
  const browser = await chromium.launch({ channel: "chrome", headless: true, chromiumSandbox: true, args: ['--disable-background-networking', '--disable-sync', '--mute-audio'] });
  try {
    const page = await browser.newPage({ serviceWorkers: "block", permissions: [] });
    await page.route("**/*", r => r.abort());
    const children = [];
    const svg = content => '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="' + viewBox + '" stroke-linejoin="round" stroke-linecap="round"><defs>' + defs + '</defs>' + content + '</svg>';
    const combined = svg(layers.map(l => l.src).join(''));
    fs.writeFileSync(folder + '/frieren.svg', combined);
    for (const { name, src } of [...layers, { name: "composite" }]) {
      const r = await page.evaluate(async ({ text, w, h, merged }) => {
        let img = new Image;
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text);
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(img, 0, 0);
        const rgba = ctx.getImageData(0, 0, w, h).data;
        let a = w, b = h, x = -1, y = -1;
        for (let i = 0; i < w * h; i++)
          if (rgba[i * 4 + 3] > 0) {
            a = Math.min(a, i % w);
            b = Math.min(b, i / w | 0);
            x = Math.max(x, i % w);
            y = Math.max(y, i / w | 0);
          }
        if (merged) {
          a = b = 0;
          x = w - 1;
          y = h - 1;
        }
        const data = ctx.getImageData(a, b, x - a + 1, y - b + 1);
        let s = '';
        for (let i = 0; i < data.data.length; i += 32000)
          s += String.fromCharCode(...data.data.subarray(i, i + 32000));
        return { width: data.width, height: data.height, left: a, top: b, data: btoa(s) };
      }, { text: src ? svg(src) : combined, w, h, merged: !src });
      const imageData = { width: r.width, height: r.height, data: new Uint8ClampedArray(Buffer.from(r.data, 'base64')) };
      if (src && !r.width) throw Error('Empty layer ' + name);
      if (src)
        children.push({ name, left: r.left, top: r.top, imageData });
      else {
        fs.writeFileSync(folder + '/frieren.psd', writePsdBuffer({ width: w, height: h, imageData, children }), { mode: 0o600 });
        console.log('layers', children.length);
      }
    }
  }
  finally {
    await browser.close();
  }
}
render().catch(e => { console.error(e); process.exitCode = 1; });
