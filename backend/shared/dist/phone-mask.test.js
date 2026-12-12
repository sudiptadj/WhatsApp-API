"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const phone_mask_1 = require("./phone-mask");
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = __importDefault(require("node:test"));
(0, node_test_1.default)('masks middle 4 digits of 10-digit local number', () => {
    strict_1.default.equal((0, phone_mask_1.maskMiddleFourDigits)('9876543210'), '987****210');
});
(0, node_test_1.default)('masks middle 4 digits of E.164 +91 number', () => {
    strict_1.default.equal((0, phone_mask_1.maskMiddleFourDigits)('+919876543210'), '+9198****3210');
});
(0, node_test_1.default)('masks middle 4 digits of formatted phone preserving punctuation', () => {
    strict_1.default.equal((0, phone_mask_1.maskMiddleFourDigits)('+91 9876-543210'), '+91 98**-**3210');
});
(0, node_test_1.default)('handles short and empty numbers safely', () => {
    strict_1.default.equal((0, phone_mask_1.maskMiddleFourDigits)(''), '');
    strict_1.default.equal((0, phone_mask_1.maskMiddleFourDigits)(null), '');
    strict_1.default.equal((0, phone_mask_1.maskMiddleFourDigits)('1234'), '****');
});
