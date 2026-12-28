import { ArrayNotEmpty, ArrayUnique, IsInt, Min } from 'class-validator';

export class CreatePartUrlsDto {
  /** Parts to sign, numbered from 1 to `part_count`. */
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  part_numbers: number[];
}
