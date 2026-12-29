import {it,expect} from 'vitest';
import {buildJobSnapshot} from '@/lib/orders/buildJobSnapshot';
import {buildPreviewSnapshot} from '@/lib/orders/buildPreviewSnapshot';
import {buildJobSnapshot as serverJob,buildPreviewSnapshot as serverPreview} from '../../supabase/functions/_shared/order-snapshot.generated.js';
it('keeps server company print instructions identical to the canonical builder',()=>{
 const input:any={item:{id:'item',quantity:5,title:'Manual',spec:{page_count:2,quantity:5,selected_options:{}},product_family_id:'family',product_families:{name:'Manual',slug:'wire-bound'}},productOptions:[],sections:[{id:'section',section_type:'body',document_id:'doc',sort_order:0,is_duplex:true,is_color:false,page_range_start:1,page_range_end:2}],documents:[{id:'doc',file_name:'manual.pdf',page_count:2,file_size:100,asset_id:'asset',storage_path:'order-items/item/manual.pdf'}]};
 expect(serverJob(input)).toEqual(buildJobSnapshot(input));
});
it('keeps server company previews identical to the canonical builder',()=>{
 const input:any={productType:'wire_bound',selectedOptions:{},productOptions:[],sections:[{id:'section',section_type:'body',document_id:'doc',sort_order:0,is_duplex:true,is_color:false,page_range_start:1,page_range_end:2}],documents:[{id:'doc',file_path:'order-items/item/manual.pdf',page_count:2,page_width_mm:210,page_height_mm:297,thumbnail_urls:['order-items/item/page-1.jpg']}]};
 expect(serverPreview(input)).toEqual(buildPreviewSnapshot(input));
});
