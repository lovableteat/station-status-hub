/**
 * The product's own schematic reader, re-exported unchanged so the answer-key score measures what users get.
 * Bundled by buildReader.mjs (pdfjs-dist is pointed at its Node build there); nothing is copied or re-implemented.
 */
export { readCircuitVectorPage, readCircuitPdfNetlist, readCircuitPdfNetlistPair, nameCircuitPageParts } from "../../../src/components/circuit-changes/circuitPdfNetlistReader";
export { readCircuitPageNetlist, circuitInkRoles, circuitReadingProblems, circuitPairReadable, shareCircuitPageScale, compareCircuitNetlists } from "../../../src/components/circuit-changes/circuitPdfNetlist";
export { circuitNameKey, circuitTokenType, circuitLabelKey } from "../../../src/components/circuit-changes/circuitPdfLocalDiff";
export { circuitPartTails, markCircuitPartNames } from "../../../src/components/circuit-changes/circuitPdfPartNames";
