import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsObject, IsOptional, IsString, IsUUID, Length, Matches, MaxLength, ValidateNested } from 'class-validator';
import {
  DELIVERY_MAX_CSV_BYTES, DELIVERY_SOURCES, PLAYOUT_DURATION_UNITS, PLAYOUT_SCREEN_MATCH, PLAYOUT_TIMESTAMP_FORMATS,
  type DeliverySource, type PlayoutDurationUnit, type PlayoutScreenMatch, type PlayoutTimestampFormat,
} from '@protarget/shared';
import { BooleanQuery, LowerUuid, Nullable, Optional, TrimText } from '../../common/inventory-validation';
import { PaginationDto } from '../../common/pagination.dto';

const header = () => [Optional(), Nullable(), TrimText(), IsString(), Length(1, 100)];
const apply = (decorators: PropertyDecorator[]) => (target: object, key: string | symbol) => decorators.forEach(decorator => decorator(target, key));

/** Column names of the CMS export (case-insensitive header match). */
export class PlayoutMappingColumnsDto {
  @ApiPropertyOptional({ example: 'Screen ID' }) @apply(header()) screen?: string;
  @ApiPropertyOptional({ example: 'Start Time' }) @apply(header()) startTime?: string;
  @ApiPropertyOptional({ example: 'Campaign' }) @apply(header()) campaign?: string;
  @ApiPropertyOptional() @apply(header()) creative?: string;
  @ApiPropertyOptional({ example: 'Duration' }) @apply(header()) duration?: string;
  @ApiPropertyOptional({ example: 'Plays' }) @apply(header()) count?: string;
  @ApiPropertyOptional() @apply(header()) externalId?: string;
}
/** Optional CMS column mapping. Absent = the file already uses the generic Protarget columns. Not allowed for DECLARED_IMPRESSION. */
export class PlayoutMappingDto {
  @ApiPropertyOptional({ type: PlayoutMappingColumnsDto }) @IsOptional() @IsObject() @ValidateNested() @Type(() => PlayoutMappingColumnsDto) columns?: PlayoutMappingColumnsDto;
  @ApiPropertyOptional({ maxLength: 64, description: 'Applied to every row when the export has no campaign column' })
  @IsOptional() @TrimText() @IsString() @Matches(/^[^\s,;"]{1,64}$/) campaignCode?: string;
  @ApiPropertyOptional({ enum: PLAYOUT_SCREEN_MATCH }) @IsOptional() @IsIn(PLAYOUT_SCREEN_MATCH) screenMatch?: PlayoutScreenMatch;
  @ApiPropertyOptional({ maxLength: 64 }) @IsOptional() @TrimText() @IsString() @Length(1, 64) connector?: string;
  @ApiPropertyOptional({ enum: PLAYOUT_TIMESTAMP_FORMATS }) @IsOptional() @IsIn(PLAYOUT_TIMESTAMP_FORMATS) timestampFormat?: PlayoutTimestampFormat;
  @ApiPropertyOptional({ example: '+03:00', description: 'UTC offset for timestamps without a zone ("Z" or ±HH:MM)' })
  @IsOptional() @TrimText() @IsString() @Matches(/^(?:Z|[+-](?:0\d|1\d|2[0-3]):?[0-5]\d)$/i) utcOffset?: string;
  @ApiPropertyOptional({ example: 'Europe/Istanbul', description: 'IANA time zone for timestamps without a zone; wins over utcOffset' })
  @IsOptional() @TrimText() @IsString() @Matches(/^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/) timeZone?: string;
  @ApiPropertyOptional({ enum: PLAYOUT_DURATION_UNITS }) @IsOptional() @IsIn(PLAYOUT_DURATION_UNITS) durationUnit?: PlayoutDurationUnit;
}

export class DeliveryImportDto {
  @ApiProperty({ enum: DELIVERY_SOURCES }) @IsIn(DELIVERY_SOURCES) source: DeliverySource;
  @ApiProperty({ maxLength: 200 }) @TrimText() @IsString() @Length(1, 200) filename: string;
  @ApiProperty({ maxLength: DELIVERY_MAX_CSV_BYTES, description: 'CSV text with header row (max bytes, UTF-8)' })
  @IsString() @Length(1, DELIVERY_MAX_CSV_BYTES) csv: string;
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000 })
  @Optional() @Nullable() @TrimText() @IsString() @MaxLength(1000) note?: string | null;
  @ApiPropertyOptional({ type: PlayoutMappingDto, description: 'CMS export column mapping (iiSignage²-style profile, overridable)' })
  @IsOptional() @IsObject() @ValidateNested() @Type(() => PlayoutMappingDto) mapping?: PlayoutMappingDto;
}

export class DeliveryRecordQueryDto extends PaginationDto {
  @ApiPropertyOptional({ format: 'uuid' }) @Optional() @LowerUuid() @IsUUID() campaignId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @Optional() @LowerUuid() @IsUUID() screenId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @Optional() @LowerUuid() @IsUUID() batchId?: string;
  @ApiPropertyOptional({ enum: DELIVERY_SOURCES }) @Optional() @IsIn(DELIVERY_SOURCES) source?: DeliverySource;
  @ApiPropertyOptional({ type: Boolean, default: false }) @BooleanQuery() @IsBoolean() includeVoided = false;
}

export class VoidDeliveryDto {
  @ApiProperty({ minLength: 3, maxLength: 500 }) @TrimText() @IsString() @Length(3, 500) reason: string;
}
