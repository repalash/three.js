import { Cache, LoadingManager } from 'three';
import { USDLoader } from '../../../../examples/jsm/loaders/USDLoader.js';
import { USDComposer, SpecType } from '../../../../examples/jsm/loaders/usd/USDComposer.js';
import { USDAParser } from '../../../../examples/jsm/loaders/usd/USDAParser.js';
import { USDCParser } from '../../../../examples/jsm/loaders/usd/USDCParser.js';

export default QUnit.module( 'Addons', () => {

	QUnit.module( 'Loaders', () => {

		QUnit.module( 'USDLoader', () => {

			QUnit.test( 'textures inherit CORS, resolve URLs once, and use the loading manager and image cache', async ( assert ) => {

				const url = '/examples/textures/uv_grid_opengl.jpg?usd-loader-settings';
				const manager = new LoadingManager();
				let completed = 0;
				manager.onLoad = () => completed ++;
				manager.setURLModifier( ( requestedURL ) => {

					assert.strictEqual( requestedURL, 'textures/image.png', 'The URL modifier receives the unresolved texture URL once per load.' );
					return url;

				} );
				const enabled = Cache.enabled;
				Cache.enabled = true;

				try {

					const composer = new USDComposer( manager );
					composer.imageLoader.setCrossOrigin( 'use-credentials' );
					const texture = composer._createTextureFromData( 'textures/image.png', null, null );
					await Promise.all( composer.texturePromises );

					assert.ok( texture.image.naturalWidth > 0 );
					assert.strictEqual( texture.image.crossOrigin, 'use-credentials' );
					assert.strictEqual( completed, 1, 'The loading manager observes texture completion.' );
					assert.strictEqual( Cache.get( `image:${ url }` ), texture.image, 'The image participates in the shared cache.' );

					const secondComposer = new USDComposer( manager );
					secondComposer.imageLoader.setCrossOrigin( 'use-credentials' );
					const secondTexture = secondComposer._createTextureFromData( 'textures/image.png', null, null );
					await Promise.all( secondComposer.texturePromises );
					assert.strictEqual( secondTexture.image, texture.image, 'Repeated texture loads reuse the cached image.' );
					assert.strictEqual( completed, 2, 'Cached loads also notify the loading manager.' );

				} finally {

					Cache.remove( `image:${ url }` );
					Cache.enabled = enabled;

				}

			} );

			QUnit.test( 'strips USDA block comments', ( assert ) => {

				const parser = new USDAParser();

				assert.strictEqual( parser._stripBlockComments( '/* x */a/* y */b/**/c' ), 'abc', 'Multiple and empty comments are removed.' );
				assert.strictEqual( parser._stripBlockComments( 'a */ b /*/ c */ d' ), 'a */ b  d', 'A stray closer is kept and the closer search starts after the opener.' );
				assert.strictEqual( parser._stripBlockComments( 'a /* unclosed' ), 'a ', 'An unclosed comment extends to the end.' );
				assert.strictEqual( parser._stripBlockComments( 'a = "x /* y" /* c */b' ), 'a = "x /* y" b', 'A /* inside a string is text.' );

			} );

			QUnit.test( 'collapses USDA triple-quoted strings into single lines', ( assert ) => {

				const parser = new USDAParser();

				assert.strictEqual( parser._collapseTripleQuotedStrings( 'b = \'\'\'x\r\ny\'\'\' c = """z"""' ), 'b = \'\'\'x\\ny\'\'\' c = """z"""', 'Both quote types are collapsed, removing \\r and escaping \\n.' );
				assert.strictEqual( parser._collapseTripleQuotedStrings( 'c = """ it\'s \'\'\' inside """' ), 'c = """ it\'s \'\'\' inside """', 'The other quote type does not close the string.' );
				assert.strictEqual( parser._collapseTripleQuotedStrings( 'd = """unclosed\nend' ), 'd = """unclosed\\nend', 'An unclosed string extends to the end.' );

			} );

			QUnit.test( 'reads the USDC string table after its count prefix', ( assert ) => {

				const parser = new USDCParser();
				const stringIndices = [ 4, 7, 9 ];
				let readIndex = 0;
				let seekOffset = null;

				parser.sections = { STRINGS: { start: 32, size: 20 } };
				parser.reader = {
					seek( offset ) {

						seekOffset = offset;

					},
					readUint64() {

						return stringIndices.length;

					},
					readUint32() {

						return stringIndices[ readIndex ++ ];

					}
				};

				parser._readStrings();

				assert.strictEqual( seekOffset, 32, 'The string section start is used.' );
				assert.deepEqual( parser.strings, stringIndices, 'Only string indices after the count are read.' );

			} );

			QUnit.test( 'resolves inherited material bindings by strength', ( assert ) => {

				const composer = new USDComposer();
				const parentBinding = {
					specType: SpecType.Relationship,
					fields: {
						bindMaterialAs: 'strongerThanDescendants',
						targetPaths: [ '/Root/Materials/Green' ]
					}
				};

				composer.externalVariantSelections = {};
				composer.specsByPath = {
					'/Root': {
						specType: SpecType.Prim,
						fields: {
							typeName: 'Xform',
							variantSelection: { Material: 'Green' },
							variantSetChildren: [ 'Material' ]
						}
					},
					'/Root/{Material=Green}/Parent.material:binding': parentBinding,
					'/Root/Parent/Mesh.material:binding': {
						specType: SpecType.Relationship,
						fields: {
							bindMaterialAs: 'weakerThanDescendants',
							targetPaths: [ '/Root/Materials/White' ]
						}
					}
				};

				assert.strictEqual(
					composer._getMaterialBindingTarget( '/Root/Parent/Mesh' ),
					'/Root/Materials/Green',
					'A stronger inherited variant binding overrides the descendant binding.'
				);

				parentBinding.fields.bindMaterialAs = 'weakerThanDescendants';
				assert.strictEqual(
					composer._getMaterialBindingTarget( '/Root/Parent/Mesh' ),
					'/Root/Materials/White',
					'A descendant binding overrides a weaker inherited binding.'
				);

			} );

			QUnit.test( 'reads USDA material binding strength metadata', ( assert ) => {

				const usda = `#usda 1.0

def Xform "Root"
{
	def Xform "Parent"
	{
		rel material:binding = </Root/Materials/Green> (
			bindMaterialAs = "strongerThanDescendants"
		)

		def Mesh "Mesh"
		{
			rel material:binding = </Root/Materials/White> (
				bindMaterialAs = "weakerThanDescendants"
			)
		}
	}
}`;

				const parsedData = new USDAParser().parseData( usda );
				const parentBinding = parsedData.specsByPath[ '/Root/Parent.material:binding' ];
				const childBinding = parsedData.specsByPath[ '/Root/Parent/Mesh.material:binding' ];

				assert.strictEqual(
					parentBinding.fields.bindMaterialAs,
					'strongerThanDescendants',
					'The parent relationship preserves stronger binding metadata.'
				);
				assert.strictEqual(
					childBinding.fields.bindMaterialAs,
					'weakerThanDescendants',
					'The child relationship preserves weaker binding metadata.'
				);

				const composer = new USDComposer();
				composer.externalVariantSelections = {};
				composer.specsByPath = parsedData.specsByPath;

				assert.strictEqual(
					composer._getMaterialBindingTarget( '/Root/Parent/Mesh' ),
					'/Root/Materials/Green',
					'A stronger USDA parent binding overrides the descendant binding.'
				);

				parentBinding.fields.bindMaterialAs = 'weakerThanDescendants';
				assert.strictEqual(
					composer._getMaterialBindingTarget( '/Root/Parent/Mesh' ),
					'/Root/Materials/White',
					'A USDA descendant binding overrides a weaker parent binding.'
				);

			} );

			QUnit.test( 'resolves connected asset inputs before fallback values', ( assert ) => {

				const usda = `#usda 1.0
(
	defaultPrim = "Root"
)

def Xform "Root"
{
	def Material "PlaneMaterial"
	{
		asset inputs:baseColorTexture = @base-color.png@
		token outputs:surface.connect = </Root/PlaneMaterial/PreviewSurface.outputs:surface>

		def Shader "BaseColor"
		{
			uniform token info:id = "UsdUVTexture"
			asset inputs:file = @fallback-orm.png@
			asset inputs:file.connect = </Root/PlaneMaterial.inputs:baseColorTexture>
			float3 outputs:rgb
		}

		def Shader "PreviewSurface"
		{
			uniform token info:id = "UsdPreviewSurface"
			color3f inputs:diffuseColor.connect = </Root/PlaneMaterial/BaseColor.outputs:rgb>
			token outputs:surface
		}
	}

	def Cube "Plane"
	{
		rel material:binding = </Root/PlaneMaterial>
	}
}`;

				const requestedURLs = [];
				const manager = new LoadingManager();
				manager.setURLModifier( ( url ) => {

					requestedURLs.push( url );
					return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

				} );

				new USDLoader( manager ).parse( usda );

				assert.deepEqual(
					requestedURLs,
					[ 'base-color.png' ],
					'The connected material input overrides the texture node fallback.'
				);

			} );

			QUnit.test( 'interprets USD color3f material inputs as linear', ( assert ) => {

				const usda = `#usda 1.0
(
	defaultPrim = "Root"
)

def Xform "Root"
{
	def Material "Material"
	{
		token outputs:surface.connect = </Root/Material/PreviewSurface.outputs:surface>

		def Shader "PreviewSurface"
		{
			uniform token info:id = "UsdPreviewSurface"
			color3f inputs:diffuseColor = (0.18, 0.18, 0.18)
			color3f inputs:emissiveColor = (0.18, 0.18, 0.18)
			token outputs:surface
		}
	}

	def Cube "Mesh"
	{
		rel material:binding = </Root/Material>
	}
}`;

				const scene = new USDLoader().parse( usda );
				const mesh = scene.getObjectByName( 'Mesh' );

				assert.closeTo( mesh.material.color.r, 0.18, 0.000001, 'Diffuse color is kept in linear Rec.709.' );
				assert.closeTo( mesh.material.emissive.r, 0.18, 0.000001, 'Emissive color is kept in linear Rec.709.' );

			} );

			QUnit.test( 'uses timeCodesPerSecond for USDA animation timing', ( assert ) => {

				const usda = `#usda 1.0
(
	defaultPrim = "Root"
	framesPerSecond = 24
	timeCodesPerSecond = 60
)

def Xform "Root"
{
	def Xform "Animated"
	{
		float3 xformOp:translate = (0, 0, 0)
		float3 xformOp:translate.timeSamples = {
			0: (0, 0, 0),
			60: (1, 0, 0),
		}
		uniform token[] xformOpOrder = ["xformOp:translate"]
	}
}`;

				const loader = new USDLoader();
				const scene = loader.parse( usda );
				const clip = scene.animations[ 0 ];
				const track = clip.tracks[ 0 ];

				assert.strictEqual( scene.animations.length, 1, 'One animation clip is created.' );
				assert.strictEqual( clip.name, 'TransformAnimation', 'Transform animation is created.' );
				assert.closeTo( clip.duration, 1, 0.000001, 'Animation duration uses timeCodesPerSecond.' );
				assert.strictEqual( track.name, 'Animated.position', 'Track targets the animated Xform.' );
				assert.deepEqual(
					Array.from( track.times ),
					[ 0, 1 ],
					'Time samples are converted to seconds.'
				);

			} );

			QUnit.test( 'keeps USDA time samples at negative time codes', ( assert ) => {

				const usda = `#usda 1.0
(
	defaultPrim = "Root"
	timeCodesPerSecond = 10
	startTimeCode = -10
	endTimeCode = 10
)

def Xform "Root"
{
	def Xform "Animated"
	{
		float3 xformOp:translate.timeSamples = {
			-10: (0, 0, 0),
			-2.5: (1, 0, 0),
			10: (2, 0, 0),
		}
		uniform token[] xformOpOrder = ["xformOp:translate"]
	}
}`;

				const { specsByPath } = new USDAParser().parseData( usda );

				assert.deepEqual(
					specsByPath[ '/Root/Animated.xformOp:translate' ].fields.timeSamples.times,
					[ - 10, - 2.5, 10 ],
					'Negative time codes are kept.'
				);

				const track = new USDLoader().parse( usda ).animations[ 0 ].tracks[ 0 ];

				assert.deepEqual(
					Array.from( track.times ),
					[ - 1, - 0.25, 1 ],
					'Every time sample becomes a keyframe.'
				);

			} );

			QUnit.test( 'applies displayColor and displayOpacity to geometric primitives', ( assert ) => {

				const usda = `#usda 1.0

def Xform "Root"
{
	def Cube "Box"
	{
		double size = 1
		color3f[] primvars:displayColor = [(0.25, 0.5, 0.75)]
		float[] primvars:displayOpacity = [0.5]
	}

	def Cylinder "Can"
	{
		color3f[] primvars:displayColor = [(1, 0, 0)]
	}
}`;

				const group = new USDLoader().parse( usda );
				const box = group.getObjectByName( 'Box' );
				const can = group.getObjectByName( 'Can' );

				assert.deepEqual( box.material.color.toArray(), [ 0.25, 0.5, 0.75 ], 'A Cube takes its displayColor.' );
				assert.strictEqual( box.material.opacity, 0.5, 'A Cube takes its displayOpacity.' );
				assert.ok( box.material.transparent, 'A Cube with displayOpacity below 1 is transparent.' );
				assert.deepEqual( can.material.color.toArray(), [ 1, 0, 0 ], 'A Cylinder takes its displayColor.' );

			} );


			QUnit.test( 'gives each texture coordinate primvar a UV channel', async ( assert ) => {

				const texture = ( name, reader, varname ) => `def Shader "${ name }"
		{
			uniform token info:id = "UsdUVTexture"
			asset inputs:file = @/examples/textures/uv_grid_opengl.jpg@
			float2 inputs:st.connect = </Root/Material/${ reader }.outputs:result>
			float3 outputs:rgb
		}
		def Shader "${ reader }"
		{
			uniform token info:id = "UsdPrimvarReader_float2"
			string inputs:varname = "${ varname }"
			float2 outputs:result
		}`;

				// The normal map (reading detail) comes before the color (reading st)
				const usda = `#usda 1.0
def Xform "Root"
{
	def Mesh "Quad"
	{
		int[] faceVertexCounts = [4]
		int[] faceVertexIndices = [0, 1, 2, 3]
		point3f[] points = [(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)]
		float2[] primvars:detail = [(0.5, 0.5), (0.5, 0.5), (0.5, 0.5), (0.5, 0.5)] (
			interpolation = "vertex"
		)
		texCoord2f[] primvars:st = [(0, 0), (1, 0), (1, 1), (0, 1)] (
			interpolation = "vertex"
		)
		rel material:binding = </Root/Material>
	}
	def Material "Material"
	{
		token outputs:surface.connect = </Root/Material/Surface.outputs:surface>
		def Shader "Surface"
		{
			uniform token info:id = "UsdPreviewSurface"
			normal3f inputs:normal.connect = </Root/Material/NormalTexture.outputs:rgb>
			color3f inputs:diffuseColor.connect = </Root/Material/ColorTexture.outputs:rgb>
			token outputs:surface
		}
		${ texture( 'NormalTexture', 'DetailReader', 'detail' ) }
		${ texture( 'ColorTexture', 'STReader', 'st' ) }
	}
}`;

				const mesh = new USDLoader().parse( usda ).getObjectByName( 'Quad' );

				assert.deepEqual( Array.from( mesh.geometry.attributes.uv.array ).slice( 0, 2 ), [ 0.5, 0.5 ], 'uv holds the first primvar the textures read (detail).' );
				assert.deepEqual( Array.from( mesh.geometry.attributes.uv1.array ).slice( 0, 4 ), [ 0, 0, 1, 0 ], 'uv1 holds the second (st).' );
				assert.strictEqual( mesh.material.normalMap.channel, 0, 'The normal map reads channel 0.' );
				assert.strictEqual( mesh.material.map.channel, 1, 'The color texture reads channel 1.' );

			} );

			QUnit.test( 'gives texture shaders outside the material the material\'s UV channels', ( assert ) => {

				const texture = ( name, reader, varname ) => `def Shader "${ name }"
		{
			uniform token info:id = "UsdUVTexture"
			asset inputs:file = @/examples/textures/uv_grid_opengl.jpg@
			float2 inputs:st.connect = </Root/Shaders/${ reader }.outputs:result>
			float3 outputs:rgb
		}
		def Shader "${ reader }"
		{
			uniform token info:id = "UsdPrimvarReader_float2"
			string inputs:varname = "${ varname }"
			float2 outputs:result
		}`;

				const usda = `#usda 1.0
def Xform "Root"
{
	def Mesh "Quad"
	{
		int[] faceVertexCounts = [4]
		int[] faceVertexIndices = [0, 1, 2, 3]
		point3f[] points = [(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)]
		float2[] primvars:detail = [(0.5, 0.5), (0.5, 0.5), (0.5, 0.5), (0.5, 0.5)] (
			interpolation = "vertex"
		)
		texCoord2f[] primvars:st = [(0, 0), (1, 0), (1, 1), (0, 1)] (
			interpolation = "vertex"
		)
		rel material:binding = </Root/Material>
	}
	def Scope "Shaders"
	{
		${ texture( 'NormalTexture', 'DetailReader', 'detail' ) }
		${ texture( 'ColorTexture', 'STReader', 'st' ) }
	}
	def Material "Material"
	{
		token outputs:surface.connect = </Root/Material/Surface.outputs:surface>
		def Shader "Surface"
		{
			uniform token info:id = "UsdPreviewSurface"
			normal3f inputs:normal.connect = </Root/Shaders/NormalTexture.outputs:rgb>
			color3f inputs:diffuseColor.connect = </Root/Shaders/ColorTexture.outputs:rgb>
			token outputs:surface
		}
	}
}`;

				const mesh = new USDLoader().parse( usda ).getObjectByName( 'Quad' );

				assert.deepEqual( Array.from( mesh.geometry.attributes.uv1.array ).slice( 0, 4 ), [ 0, 0, 1, 0 ], 'uv1 holds st.' );
				assert.strictEqual( mesh.material.normalMap.channel, 0, 'The normal map reads channel 0 (detail).' );
				assert.strictEqual( mesh.material.map.channel, 1, 'The color texture reads channel 1 (st).' );

			} );

			QUnit.test( 'reads the texture coordinate primvar a variant sets', ( assert ) => {

				// The reader names st1; the selected variant of Root changes it to st
				const usda = `#usda 1.0
def Xform "Root" (
	variants = {
		string look = "plain"
	}
)
{
	def Mesh "Quad"
	{
		int[] faceVertexCounts = [4]
		int[] faceVertexIndices = [0, 1, 2, 3]
		point3f[] points = [(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)]
		texCoord2f[] primvars:st = [(0, 0), (1, 0), (1, 1), (0, 1)] (
			interpolation = "vertex"
		)
		texCoord2f[] primvars:st1 = [(0.5, 0.5), (0.5, 0.5), (0.5, 0.5), (0.5, 0.5)] (
			interpolation = "vertex"
		)
		rel material:binding = </Root/Material>
	}
	def Material "Material"
	{
		token outputs:surface.connect = </Root/Material/Surface.outputs:surface>
		def Shader "Surface"
		{
			uniform token info:id = "UsdPreviewSurface"
			color3f inputs:diffuseColor.connect = </Root/Material/Texture.outputs:rgb>
			token outputs:surface
		}
		def Shader "Texture"
		{
			uniform token info:id = "UsdUVTexture"
			asset inputs:file = @/examples/textures/uv_grid_opengl.jpg@
			float2 inputs:st.connect = </Root/Material/Reader.outputs:result>
			float3 outputs:rgb
		}
		def Shader "Reader"
		{
			uniform token info:id = "UsdPrimvarReader_float2"
			string inputs:varname = "st1"
			float2 outputs:result
		}
	}
}`;

				// The variant's specs as USDCParser gives them; USDAParser reads no variantSet bodies
				const data = new USDAParser().parseData( usda );
				data.specsByPath[ '/Root' ].fields.variantSetChildren = [ 'look' ];
				data.specsByPath[ '/Root/{look=plain}' ] = { specType: SpecType.Variant, fields: { primChildren: [ 'Material' ] } };
				data.specsByPath[ '/Root/{look=plain}/Material' ] = { specType: SpecType.Prim, fields: { specifier: 'over', primChildren: [ 'Reader' ] } };
				data.specsByPath[ '/Root/{look=plain}/Material/Reader' ] = { specType: SpecType.Prim, fields: { specifier: 'over' } };
				data.specsByPath[ '/Root/{look=plain}/Material/Reader.inputs:varname' ] = { specType: SpecType.Attribute, fields: { typeName: 'string', default: 'st' } };

				const mesh = new USDComposer( new LoadingManager() ).compose( data ).getObjectByName( 'Quad' );

				assert.deepEqual( Array.from( mesh.geometry.attributes.uv.array ).slice( 0, 4 ), [ 0, 0, 1, 0 ], 'uv holds st, the primvar the variant sets.' );
				assert.strictEqual( mesh.material.map.channel, 0, 'The color texture reads channel 0.' );

			} );

			QUnit.test( 'gives a referenced mesh the UV channels of the material the referencing prim binds', ( assert ) => {

				const texture = ( name, reader, varname ) => `def Shader "${ name }"
		{
			uniform token info:id = "UsdUVTexture"
			asset inputs:file = @/examples/textures/uv_grid_opengl.jpg@
			float2 inputs:st.connect = </Root/Material/${ reader }.outputs:result>
			float3 outputs:rgb
		}
		def Shader "${ reader }"
		{
			uniform token info:id = "UsdPrimvarReader_float2"
			string inputs:varname = "${ varname }"
			float2 outputs:result
		}`;

				// A mesh with st and st1, and no material
				const geometry = `#usda 1.0
def Xform "Geometry"
{
	def Mesh "Quad"
	{
		int[] faceVertexCounts = [4]
		int[] faceVertexIndices = [0, 1, 2, 3]
		point3f[] points = [(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)]
		texCoord2f[] primvars:st = [(0, 0), (1, 0), (1, 1), (0, 1)] (
			interpolation = "vertex"
		)
		texCoord2f[] primvars:st1 = [(0.5, 0.5), (0.5, 0.5), (0.5, 0.5), (0.5, 0.5)] (
			interpolation = "vertex"
		)
	}
}`;

				// The referencing prim binds a material whose normal map (reading st1) comes before its color (reading st)
				const usda = `#usda 1.0
def Xform "Root"
{
	def Xform "Model" (
		prepend references = @./geometry.usda@
	)
	{
		rel material:binding = </Root/Material>
	}
	def Material "Material"
	{
		token outputs:surface.connect = </Root/Material/Surface.outputs:surface>
		def Shader "Surface"
		{
			uniform token info:id = "UsdPreviewSurface"
			normal3f inputs:normal.connect = </Root/Material/NormalTexture.outputs:rgb>
			color3f inputs:diffuseColor.connect = </Root/Material/ColorTexture.outputs:rgb>
			token outputs:surface
		}
		${ texture( 'NormalTexture', 'ST1Reader', 'st1' ) }
		${ texture( 'ColorTexture', 'STReader', 'st' ) }
	}
}`;

				const parser = new USDAParser();
				const assets = { 'geometry.usda': parser.parseData( geometry ) };
				const mesh = new USDComposer( new LoadingManager() ).compose( parser.parseData( usda ), assets ).getObjectByName( 'Model' );
				const uvs = ( texture ) => Array.from( mesh.geometry.attributes[ texture.channel === 0 ? 'uv' : 'uv' + texture.channel ].array );

				assert.deepEqual( uvs( mesh.material.normalMap ).slice( 0, 2 ), [ 0.5, 0.5 ], 'The normal map\'s channel holds st1.' );
				assert.deepEqual( uvs( mesh.material.map ).slice( 0, 4 ), [ 0, 0, 1, 0 ], 'The color texture\'s channel holds st.' );

			} );

			QUnit.test( 'follows a chain of transforms to the texture\'s UV set', ( assert ) => {

				// The normal map reads st1 directly; the color reads st through two transforms
				const usda = `#usda 1.0
def Xform "Root"
{
	def Mesh "Quad"
	{
		int[] faceVertexCounts = [4]
		int[] faceVertexIndices = [0, 1, 2, 3]
		point3f[] points = [(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)]
		texCoord2f[] primvars:st = [(0, 0), (1, 0), (1, 1), (0, 1)] (
			interpolation = "vertex"
		)
		texCoord2f[] primvars:st1 = [(0.5, 0.5), (0.5, 0.5), (0.5, 0.5), (0.5, 0.5)] (
			interpolation = "vertex"
		)
		rel material:binding = </Root/Material>
	}
	def Material "Material"
	{
		token outputs:surface.connect = </Root/Material/Surface.outputs:surface>
		def Shader "Surface"
		{
			uniform token info:id = "UsdPreviewSurface"
			normal3f inputs:normal.connect = </Root/Material/NormalTexture.outputs:rgb>
			color3f inputs:diffuseColor.connect = </Root/Material/ColorTexture.outputs:rgb>
			token outputs:surface
		}
		def Shader "NormalTexture"
		{
			uniform token info:id = "UsdUVTexture"
			asset inputs:file = @/examples/textures/uv_grid_opengl.jpg@
			float2 inputs:st.connect = </Root/Material/ST1Reader.outputs:result>
			float3 outputs:rgb
		}
		def Shader "ST1Reader"
		{
			uniform token info:id = "UsdPrimvarReader_float2"
			string inputs:varname = "st1"
			float2 outputs:result
		}
		def Shader "ColorTexture"
		{
			uniform token info:id = "UsdUVTexture"
			asset inputs:file = @/examples/textures/uv_grid_opengl.jpg@
			float2 inputs:st.connect = </Root/Material/Outer.outputs:result>
			float3 outputs:rgb
		}
		def Shader "Outer"
		{
			uniform token info:id = "UsdTransform2d"
			float2 inputs:in.connect = </Root/Material/Inner.outputs:result>
			float2 outputs:result
		}
		def Shader "Inner"
		{
			uniform token info:id = "UsdTransform2d"
			float2 inputs:in.connect = </Root/Material/STReader.outputs:result>
			float2 outputs:result
		}
		def Shader "STReader"
		{
			uniform token info:id = "UsdPrimvarReader_float2"
			string inputs:varname = "st"
			float2 outputs:result
		}
	}
}`;

				const mesh = new USDLoader().parse( usda ).getObjectByName( 'Quad' );

				assert.deepEqual( Array.from( mesh.geometry.attributes.uv1.array ).slice( 0, 4 ), [ 0, 0, 1, 0 ], 'uv1 holds st.' );
				assert.strictEqual( mesh.material.normalMap.channel, 0, 'The normal map reads channel 0 (st1).' );
				assert.strictEqual( mesh.material.map.channel, 1, 'The color texture reads channel 1 (st), through both transforms.' );

			} );

			QUnit.test( 'gives every corner the value of a constant or uniform texture coordinate primvar', ( assert ) => {

				// Two triangles whose material reads `name`
				const quad = ( name, values, subsets ) => `#usda 1.0
def Xform "Root"
{
	def Mesh "Quad"
	{
		int[] faceVertexCounts = [3, 3]
		int[] faceVertexIndices = [0, 1, 2, 0, 2, 3]
		point3f[] points = [(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)]
		texCoord2f[] primvars:st = [(0, 0), (1, 0), (1, 1), (0, 1)] (
			interpolation = "vertex"
		)
		float2[] primvars:${ name } = ${ values }
		rel material:binding = </Root/Material>
		${ subsets ? `def GeomSubset "All"
		{
			uniform token elementType = "face"
			uniform token familyName = "materialBind"
			int[] indices = [0, 1]
			rel material:binding = </Root/Material>
		}` : '' }
	}
	def Material "Material"
	{
		token outputs:surface.connect = </Root/Material/Surface.outputs:surface>
		def Shader "Surface"
		{
			uniform token info:id = "UsdPreviewSurface"
			color3f inputs:diffuseColor.connect = </Root/Material/Texture.outputs:rgb>
			token outputs:surface
		}
		def Shader "Texture"
		{
			uniform token info:id = "UsdUVTexture"
			float2 inputs:st.connect = </Root/Material/Reader.outputs:result>
			float3 outputs:rgb
		}
		def Shader "Reader"
		{
			uniform token info:id = "UsdPrimvarReader_float2"
			string inputs:varname = "${ name }"
			float2 outputs:result
		}
	}
}`;

				const uvOf = ( usda ) => new USDLoader().parse( usda ).getObjectByName( 'Quad' ).geometry.attributes.uv;

				for ( const subsets of [ false, true ] ) {

					const constant = uvOf( quad( 'fixed', '[(0.25, 0.75)]', subsets ) );
					assert.strictEqual( constant.count, 6, `A constant primvar has a value per corner${ subsets ? ', with subsets' : '' }.` );
					assert.deepEqual( Array.from( constant.array ).slice( 8, 12 ), [ 0.25, 0.75, 0.25, 0.75 ], 'Each corner has the one value.' );

					const uniform = uvOf( quad( 'perFace', '[(0.25, 0.25), (0.75, 0.75)]', subsets ) );
					assert.strictEqual( uniform.count, 6, `A uniform primvar has a value per corner${ subsets ? ', with subsets' : '' }.` );
					assert.deepEqual( Array.from( uniform.array ), [ 0.25, 0.25, 0.25, 0.25, 0.25, 0.25, 0.75, 0.75, 0.75, 0.75, 0.75, 0.75 ], 'Each corner has its face\'s value.' );

				}

				const unmatched = uvOf( quad( 'odd', '[(0, 0), (1, 1), (0.5, 0.5)]', false ) );
				assert.notOk( unmatched && unmatched.count !== 6, 'A primvar of no matching size gives no uv of another size.' );

			} );

			QUnit.test( 'reads texture coordinates by their authored interpolation', ( assert ) => {

				// Four points and four face-vertices, starting at point 1
				const quad = ( primvars, subsets ) => `#usda 1.0
def Xform "Root"
{
	def Mesh "Quad"
	{
		int[] faceVertexCounts = [4]
		int[] faceVertexIndices = [1, 2, 3, 0]
		point3f[] points = [(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)]
		${ primvars }
		${ subsets ? `def GeomSubset "All"
		{
			uniform token elementType = "face"
			uniform token familyName = "materialBind"
			int[] indices = [0]
		}` : '' }
	}
}`;
				const faceVarying = `texCoord2f[] primvars:st = [(0.1, 0.1), (0.2, 0.2), (0.3, 0.3), (0.4, 0.4)] (
			interpolation = "faceVarying"
		)`;
				const indexedVertex = `texCoord2f[] primvars:st = [(0.1, 0.1), (0.9, 0.9)] (
			interpolation = "vertex"
		)
		int[] primvars:st:indices = [0, 1, 1, 0]`;

				const data = new USDAParser().parseData( quad( faceVarying, false ) );
				assert.strictEqual( data.specsByPath[ '/Root/Quad.primvars:st' ].fields.interpolation, 'faceVarying', 'USDAParser keeps the interpolation.' );

				const firstTriangle = ( usda ) => Array.from( new USDLoader().parse( usda ).getObjectByName( 'Quad' ).geometry.attributes.uv.array ).slice( 0, 6 ).map( v => Math.round( v * 10 ) / 10 );

				for ( const subsets of [ false, true ] ) {

					assert.deepEqual( firstTriangle( quad( faceVarying, subsets ) ), [ 0.1, 0.1, 0.2, 0.2, 0.3, 0.3 ], `faceVarying values follow the face-vertices${ subsets ? ', with subsets' : '' }.` );
					assert.deepEqual( firstTriangle( quad( indexedVertex, subsets ) ), [ 0.9, 0.9, 0.9, 0.9, 0.1, 0.1 ], `Indexed vertex values follow the points${ subsets ? ', with subsets' : '' }.` );

				}

			} );

			QUnit.test( 'gives a primitive\'s textures its one generated UV set', ( assert ) => {

				const texture = ( name, reader, varname ) => `def Shader "${ name }"
		{
			uniform token info:id = "UsdUVTexture"
			asset inputs:file = @/examples/textures/uv_grid_opengl.jpg@
			float2 inputs:st.connect = </Root/Material/${ reader }.outputs:result>
			float3 outputs:rgb
		}
		def Shader "${ reader }"
		{
			uniform token info:id = "UsdPrimvarReader_float2"
			string inputs:varname = "${ varname }"
			float2 outputs:result
		}`;

				// The normal map (reading st1) comes before the color (reading st)
				const usda = `#usda 1.0
def Xform "Root"
{
	def Cube "Box"
	{
		rel material:binding = </Root/Material>
	}
	def Material "Material"
	{
		token outputs:surface.connect = </Root/Material/Surface.outputs:surface>
		def Shader "Surface"
		{
			uniform token info:id = "UsdPreviewSurface"
			normal3f inputs:normal.connect = </Root/Material/NormalTexture.outputs:rgb>
			color3f inputs:diffuseColor.connect = </Root/Material/ColorTexture.outputs:rgb>
			token outputs:surface
		}
		${ texture( 'NormalTexture', 'ST1Reader', 'st1' ) }
		${ texture( 'ColorTexture', 'STReader', 'st' ) }
	}
}`;

				const mesh = new USDLoader().parse( usda ).getObjectByName( 'Box' );

				assert.ok( mesh.geometry.attributes.uv && ! mesh.geometry.attributes.uv1, 'The box has one UV set.' );
				assert.strictEqual( mesh.material.map.channel, 0, 'The color texture reads it.' );

			} );

			QUnit.test( 'gives a texture without a coordinate connection the default UV set', ( assert ) => {

				// The normal map reads detail; the color texture has no inputs:st connection
				const usda = `#usda 1.0
def Xform "Root"
{
	def Mesh "Quad"
	{
		int[] faceVertexCounts = [4]
		int[] faceVertexIndices = [0, 1, 2, 3]
		point3f[] points = [(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)]
		float2[] primvars:detail = [(0.5, 0.5), (0.5, 0.5), (0.5, 0.5), (0.5, 0.5)] (
			interpolation = "vertex"
		)
		texCoord2f[] primvars:st = [(0, 0), (1, 0), (1, 1), (0, 1)] (
			interpolation = "vertex"
		)
		rel material:binding = </Root/Material>
	}
	def Material "Material"
	{
		token outputs:surface.connect = </Root/Material/Surface.outputs:surface>
		def Shader "Surface"
		{
			uniform token info:id = "UsdPreviewSurface"
			normal3f inputs:normal.connect = </Root/Material/NormalTexture.outputs:rgb>
			color3f inputs:diffuseColor.connect = </Root/Material/ColorTexture.outputs:rgb>
			token outputs:surface
		}
		def Shader "NormalTexture"
		{
			uniform token info:id = "UsdUVTexture"
			asset inputs:file = @/examples/textures/uv_grid_opengl.jpg@
			float2 inputs:st.connect = </Root/Material/DetailReader.outputs:result>
			float3 outputs:rgb
		}
		def Shader "DetailReader"
		{
			uniform token info:id = "UsdPrimvarReader_float2"
			string inputs:varname = "detail"
			float2 outputs:result
		}
		def Shader "ColorTexture"
		{
			uniform token info:id = "UsdUVTexture"
			asset inputs:file = @/examples/textures/uv_grid_opengl.jpg@
			float3 outputs:rgb
		}
	}
}`;

				const mesh = new USDLoader().parse( usda ).getObjectByName( 'Quad' );
				const uvs = ( texture ) => Array.from( mesh.geometry.attributes[ texture.channel === 0 ? 'uv' : 'uv' + texture.channel ].array );

				assert.deepEqual( uvs( mesh.material.normalMap ).slice( 0, 2 ), [ 0.5, 0.5 ], 'The normal map\'s channel holds detail.' );
				assert.deepEqual( uvs( mesh.material.map ).slice( 0, 4 ), [ 0, 0, 1, 0 ], 'The color texture\'s channel holds the default set, st.' );

			} );

			QUnit.test( 'gives OpenPBR image nodes the default UV set', ( assert ) => {

				// The PreviewSurface's normal map reads detail; the OpenPBR base color is an arnold:image
				const usda = `#usda 1.0
def Xform "Root"
{
	def Mesh "Quad"
	{
		int[] faceVertexCounts = [4]
		int[] faceVertexIndices = [0, 1, 2, 3]
		point3f[] points = [(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)]
		float2[] primvars:detail = [(0.5, 0.5), (0.5, 0.5), (0.5, 0.5), (0.5, 0.5)] (
			interpolation = "vertex"
		)
		texCoord2f[] primvars:st = [(0, 0), (1, 0), (1, 1), (0, 1)] (
			interpolation = "vertex"
		)
		rel material:binding = </Root/Material>
	}
	def Material "Material"
	{
		token outputs:surface.connect = </Root/Material/Surface.outputs:surface>
		token outputs:arnold:surface.connect = </Root/Material/PBR.outputs:surface>
		def Shader "Surface"
		{
			uniform token info:id = "UsdPreviewSurface"
			normal3f inputs:normal.connect = </Root/Material/NormalTexture.outputs:rgb>
			token outputs:surface
		}
		def Shader "NormalTexture"
		{
			uniform token info:id = "UsdUVTexture"
			asset inputs:file = @/examples/textures/uv_grid_opengl.jpg@
			float2 inputs:st.connect = </Root/Material/DetailReader.outputs:result>
			float3 outputs:rgb
		}
		def Shader "DetailReader"
		{
			uniform token info:id = "UsdPrimvarReader_float2"
			string inputs:varname = "detail"
			float2 outputs:result
		}
		def Shader "PBR"
		{
			uniform token info:id = "arnold:openpbr_surface"
			color3f inputs:base_color.connect = </Root/Material/Image.outputs:rgb>
			token outputs:surface
		}
		def Shader "Image"
		{
			uniform token info:id = "arnold:image"
			asset inputs:filename = @/examples/textures/uv_grid_directx.jpg@
			color3f outputs:rgb
		}
	}
}`;

				const mesh = new USDLoader().parse( usda ).getObjectByName( 'Quad' );
				const uvs = ( texture ) => Array.from( mesh.geometry.attributes[ texture.channel === 0 ? 'uv' : 'uv' + texture.channel ].array );

				assert.notStrictEqual( mesh.material.map, mesh.material.normalMap, 'The map is the Arnold image.' );
				assert.deepEqual( uvs( mesh.material.normalMap ).slice( 0, 2 ), [ 0.5, 0.5 ], 'The normal map\'s channel holds detail.' );
				assert.deepEqual( uvs( mesh.material.map ).slice( 0, 4 ), [ 0, 0, 1, 0 ], 'The Arnold image\'s channel holds the default set, st.' );

			} );

			QUnit.test( 'reads texture coordinates from the primvar the material reads', ( assert ) => {

				const QUAD = '[(0, 0), (1, 0), (1, 1), (0, 1)]';

				const quad = ( uvs, material = '' ) => `#usda 1.0
def Xform "Root"
{
	def Mesh "Quad"
	{
		int[] faceVertexCounts = [4]
		int[] faceVertexIndices = [0, 1, 2, 3]
		point3f[] points = [(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)]
		${ Object.entries( uvs ).map( ( [ name, [ type, values ]] ) => `${ type } primvars:${ name } = ${ values } (
			interpolation = "vertex"
		)` ).join( '\n\t\t' ) }
		${ material ? 'rel material:binding = </Root/Material>' : '' }
	}
	${ material ? `def Material "Material"
	{
		${ material }
	}` : '' }
}`;

				// A UsdPreviewSurface whose color is a texture read through "Reader", plus `extra` shaders
				const textured = ( varname, extra = '', mat = '/Root/Material' ) => `token outputs:surface.connect = <${ mat }/Surface.outputs:surface>
		${ extra }
		def Shader "Surface"
		{
			uniform token info:id = "UsdPreviewSurface"
			color3f inputs:diffuseColor.connect = <${ mat }/Texture.outputs:rgb>
			token outputs:surface
		}
		def Shader "Texture"
		{
			uniform token info:id = "UsdUVTexture"
			float2 inputs:st.connect = <${ mat }/Reader.outputs:result>
			float3 outputs:rgb
		}
		def Shader "Reader"
		{
			uniform token info:id = "UsdPrimvarReader_float2"
			${ varname }
			float2 outputs:result
		}`;

				const uvOf = ( usda ) => {

					const uv = new USDLoader().parse( usda ).getObjectByName( 'Quad' ).geometry.attributes.uv;
					return uv && Array.from( uv.array ).slice( 0, 4 );

				};

				assert.deepEqual( uvOf( quad( { Texture_uv: [ 'float2[]', QUAD ] }, textured( 'string inputs:varname = "Texture_uv"' ) ) ), [ 0, 0, 1, 0 ], 'The float2[] primvar the texture\'s reader names is the UV set.' );

				const connected = `string inputs:frame:stPrimvarName = "myUVs"
		${ textured( 'string inputs:varname.connect = </Root/Material.inputs:frame:stPrimvarName>' ) }`;
				assert.ok( uvOf( quad( { myUVs: [ 'float2[]', QUAD ] }, connected ) ), 'The varname is followed through a connection.' );

				const unused = `def Shader "Unused"
		{
			uniform token info:id = "UsdPrimvarReader_float2"
			string inputs:varname = "unused"
			float2 outputs:result
		}`;
				const uvs = { unused: [ 'float2[]', '[(0.5, 0.5), (0.5, 0.5), (0.5, 0.5), (0.5, 0.5)]' ], st: [ 'texCoord2f[]', QUAD ] };
				assert.deepEqual( uvOf( quad( uvs, textured( 'string inputs:varname = "st"', unused ) ) ), [ 0, 0, 1, 0 ], 'A reader nothing uses does not decide.' );

				assert.ok( uvOf( quad( { Texture_uv: [ 'float2[]', QUAD ] } ) ), 'Without a material, a float2[] primvar is the UV set.' );

				const transformed = `token outputs:surface.connect = </Root/Material/Surface.outputs:surface>
		def Shader "Surface"
		{
			uniform token info:id = "UsdPreviewSurface"
			color3f inputs:diffuseColor.connect = </Root/Material/Texture.outputs:rgb>
			token outputs:surface
		}
		def Shader "Texture"
		{
			uniform token info:id = "UsdUVTexture"
			float2 inputs:st.connect = </Root/Material/Transform.outputs:result>
			float3 outputs:rgb
		}
		def Shader "Transform"
		{
			uniform token info:id = "UsdTransform2d"
			float2 inputs:translation.connect = </Root/Material/Offset.outputs:result>
			float2 inputs:in.connect = </Root/Material/Reader.outputs:result>
			float2 outputs:result
		}
		def Shader "Offset"
		{
			uniform token info:id = "UsdPrimvarReader_float2"
			string inputs:varname = "offset"
			float2 outputs:result
		}
		def Shader "Reader"
		{
			uniform token info:id = "UsdPrimvarReader_float2"
			string inputs:varname = "st"
			float2 outputs:result
		}`;
				const offsetAndST = { offset: [ 'float2[]', '[(0.5, 0.5), (0.5, 0.5), (0.5, 0.5), (0.5, 0.5)]' ], st: [ 'texCoord2f[]', QUAD ] };
				assert.deepEqual( uvOf( quad( offsetAndST, transformed ) ), [ 0, 0, 1, 0 ], 'A reader feeding a transform\'s translation is not the UV set.' );

				const subsets = `#usda 1.0
def Xform "Root"
{
	def Mesh "Quad"
	{
		int[] faceVertexCounts = [4]
		int[] faceVertexIndices = [0, 1, 2, 3]
		point3f[] points = [(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)]
		float2[] primvars:other = [(0.5, 0.5), (0.5, 0.5), (0.5, 0.5), (0.5, 0.5)] (
			interpolation = "vertex"
		)
		texCoord2f[] primvars:st = ${ QUAD } (
			interpolation = "vertex"
		)
		rel material:binding = </Root/Material>
		def GeomSubset "All"
		{
			uniform token elementType = "face"
			uniform token familyName = "materialBind"
			int[] indices = [0]
			rel material:binding = </Root/Sub>
		}
	}
	def Material "Material"
	{
		${ textured( 'string inputs:varname = "other"' ) }
	}
	def Material "Sub"
	{
		${ textured( 'string inputs:varname = "st"', '', '/Root/Sub' ) }
	}
}`;
				assert.deepEqual( uvOf( subsets ), [ 0, 0, 1, 0 ], 'With subsets, the materials they are drawn with decide, not a mesh material they replace.' );

				const twoSubsets = `#usda 1.0
def Xform "Root"
{
	def Mesh "Quad"
	{
		int[] faceVertexCounts = [3, 3]
		int[] faceVertexIndices = [0, 1, 2, 0, 2, 3]
		point3f[] points = [(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)]
		float2[] primvars:other = [(0.5, 0.5), (0.5, 0.5), (0.5, 0.5), (0.5, 0.5)] (
			interpolation = "vertex"
		)
		texCoord2f[] primvars:st = ${ QUAD } (
			interpolation = "vertex"
		)
		def GeomSubset "First"
		{
			uniform token elementType = "face"
			uniform token familyName = "materialBind"
			int[] indices = [0]
			rel material:binding = </Root/A>
		}
		def GeomSubset "Second"
		{
			uniform token elementType = "face"
			uniform token familyName = "materialBind"
			int[] indices = [1]
			rel material:binding = </Root/B>
		}
	}
	def Material "A"
	{
		${ textured( 'string inputs:varname = "other"', '', '/Root/A' ) }
	}
	def Material "B"
	{
		${ textured( 'string inputs:varname = "st"', '', '/Root/B' ) }
	}
}`;
				const twoUV = Array.from( new USDLoader().parse( twoSubsets ).getObjectByName( 'Quad' ).geometry.attributes.uv.array );
				assert.deepEqual( twoUV.slice( 6, 12 ), [ 0, 0, 1, 1, 0, 1 ], 'Each subset takes the UV set its own material reads.' );

			} );

		} );

	} );

} );
