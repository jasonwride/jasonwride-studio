/** It snows at the lake from December to March */
export const isWinter = (month = new Date().getMonth()) => month === 11 || month < 3;
