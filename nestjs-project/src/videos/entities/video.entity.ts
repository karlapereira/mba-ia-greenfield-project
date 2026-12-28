import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Channel } from '../../channels/entities/channel.entity';
import { bigintNumberTransformer } from '../../common/database/bigint-number.transformer';
import type { VideoFailureCode } from '../videos.constants';

export enum VideoProcessingStatus {
  PENDING_UPLOAD = 'pending_upload',
  UPLOADING = 'uploading',
  UPLOADED = 'uploaded',
  PROCESSING = 'processing',
  READY = 'ready',
  FAILED = 'failed',
  ABANDONED = 'abandoned',
}

@Entity('videos')
@Index(['channel_id', 'processing_status'])
@Index(['processing_status', 'updated_at'])
export class Video {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  channel_id: string;

  @Column({ type: 'varchar', length: 255 })
  original_filename: string;

  @Column({
    type: 'enum',
    enum: VideoProcessingStatus,
    default: VideoProcessingStatus.PENDING_UPLOAD,
  })
  processing_status: VideoProcessingStatus;

  /** `NULL` means draft. */
  @Column({ type: 'timestamp', nullable: true })
  published_at: Date | null;

  /** Set only while a multipart upload may still be open in storage. */
  @Column({ type: 'text', nullable: true })
  upload_id: string | null;

  @Column({ type: 'integer' })
  part_size_bytes: number;

  @Column({ type: 'bigint', transformer: bigintNumberTransformer })
  declared_size_bytes: number;

  @Column({
    type: 'bigint',
    nullable: true,
    transformer: bigintNumberTransformer,
  })
  size_bytes: number | null;

  /** Set only while a verified object exists in storage. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  original_key: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  thumbnail_key: string | null;

  @Column({ type: 'double precision', nullable: true })
  duration_seconds: number | null;

  @Column({ type: 'integer', nullable: true })
  width: number | null;

  @Column({ type: 'integer', nullable: true })
  height: number | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  container: string | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  video_codec: string | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  audio_codec: string | null;

  @Column({
    type: 'bigint',
    nullable: true,
    transformer: bigintNumberTransformer,
  })
  bit_rate: number | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  failure_code: VideoFailureCode | null;

  /** Internal description; never returned by the API. */
  @Column({ type: 'text', nullable: true })
  failure_message: string | null;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;

  @ManyToOne(() => Channel, (channel) => channel.videos)
  @JoinColumn({ name: 'channel_id' })
  channel: Channel;
}
