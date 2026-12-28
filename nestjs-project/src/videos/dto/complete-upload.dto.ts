import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsInt,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class CompletedPartDto {
  @IsInt()
  @Min(1)
  part_number: number;

  /** `ETag` response header of the part upload, including its quotes. */
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  etag: string;
}

export class CompleteUploadDto {
  /** One entry for each part, from 1 to `part_count`. */
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => CompletedPartDto)
  parts: CompletedPartDto[];
}
