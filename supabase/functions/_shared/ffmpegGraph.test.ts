import { assert, assertEquals, assertThrows } from 'jsr:@std/assert@1';

import { withGraph } from './ffmpegJob.ts';
import { buildOverlayGraph, overlayCommand } from './ffmpegOverlay.ts';

Deno.test('a graph of several chains is written inline, on one line', () => {
  assertEquals(
    withGraph('ffmpeg -i {input} -filter_complex {graph} -map "[b]" {output}', '[0:v]null[a];\n[a]null[b]'),
    'ffmpeg -i {input} -filter_complex "[0:v]null[a];[a]null[b]" -map "[b]" {output}',
  );
});

Deno.test('burnt shapes are read from an uploaded script, never from inline data', () => {
  const timeline = { width: 1080, height: 1920, texts: [], images: [] } as never;
  const graph = buildOverlayGraph({ timeline, images: [], ass: '[Script Info]' });
  const command = withGraph(overlayCommand({ inputCount: 1, hasImages: false }), graph, '{input1}');
  assert(command.includes(`-filter_complex "[0:v]subtitles=filename='{input1}'[outv]"`));
  assert(!/data:|_script|\{ass\}|\{graph\}/.test(command));
  assertThrows(() => withGraph('{graph}', graph));
});
