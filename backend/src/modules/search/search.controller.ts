import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { GlobalSearchQueryDto } from './dto/search.dto';
import { SearchService } from './search.service';

@ApiTags('Search')
@Controller('search')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  @Get()
  @ApiOperation({
    summary: 'SRCH-01: Global parallel grouped search gated by view permissions',
  })
  search(@Query() query: GlobalSearchQueryDto, @CurrentUser() actor: AuthUser) {
    return this.searchService.search(query, actor);
  }
}
