import { sanitizeFilename } from './filename.util';

describe('sanitizeFilename', () => {
  it.each([
    ['plain name', 'video.mp4', 'video.mp4'],
    ['unix path', '../../etc/passwd', 'passwd'],
    ['windows path', 'C:\\Users\\me\\clip.mov', 'clip.mov'],
    ['control characters', 'a\r\nb\0\u007f.mp4', 'ab.mp4'],
    ['bidirectional override', 'video\u202E4pm.exe', 'video4pm.exe'],
    ['surrounding spaces', '  clip.mp4 ', 'clip.mp4'],
    ['unicode', 'Férias 🎬 日本.mp4', 'Férias 🎬 日本.mp4'],
    ['empty after cleaning', '\n\t', 'video'],
    ['only spaces', '   ', 'video'],
    ['trailing separator', 'folder/', 'video'],
    ['relative segment', '..', 'video'],
  ])('should handle %s', (_case, input, expected) => {
    expect(sanitizeFilename(input)).toBe(expected);
  });
});
