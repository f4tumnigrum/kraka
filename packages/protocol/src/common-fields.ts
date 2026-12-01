import * as v from "valibot";

// Field schemas shared by several files of this package. The package root does not export them.

export const unixMilliseconds = v.pipe(v.number(), v.safeInteger(), v.minValue(0));

export const safeCounter = v.pipe(v.number(), v.safeInteger(), v.minValue(0));

export const positiveCounter = v.pipe(v.number(), v.safeInteger(), v.minValue(1));

export const confirmationCode = v.pipe(v.string(), v.regex(/^\d{6}$/));

export const pageNext = v.nullable(v.pipe(v.string(), v.minLength(1)));
