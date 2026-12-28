import { IsInt, IsString, MaxLength, Min, MinLength } from 'class-validator';

export class CreateVideoDto {
  /** Name of the file being uploaded, used later as the download name. */
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  filename: string;

  /** Exact size of the file. The upload is rejected if the stored size differs. */
  @IsInt()
  @Min(1)
  size_bytes: number;
}
